/* Photoelastic overlay. WebGL 2 batches discs, WebGL 1 draws them individually. */
function createGpuOptics(layer = null, maxDiscs = forceModel.maxDiscs) {
  const canvas = layer || document.createElement('canvas');
  const options = { alpha: false, antialias: false, depth: false,
    stencil: false, preserveDrawingBuffer: true, failIfMajorPerformanceCaveat: true };
  const batch = canvas.getContext('webgl2', options);
  const gl = batch || canvas.getContext('webgl', options);
  if (!gl) return null;
  const maxLoads = 16;
  const loadRowsPerTile = 16;
  const loadTexWidth = maxLoads * loadRowsPerTile; // 256 px wide -> 2D load texture scales to 65k+ discs on mobile!
  const loadTexHeight = Math.ceil(maxDiscs / loadRowsPerTile);
  const program = gl.createProgram();
  function attach(target, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(target, shader);
    gl.deleteShader(shader);
  }
  let vertex = `
    attribute vec2 corner;
    uniform vec4 rectangle;
    varying highp vec2 point;
    void main() {
      point = corner;
      gl_Position = vec4(rectangle.xy + corner * rectangle.zw, 0., 1.);
    }`;
  const color = `
      float magnitude = length(stress);
      vec3 intensity = vec3(filters.x);
      if (magnitude >= .1) {
        float orientation = dot(stress,filters.yz) / magnitude;
        float isoclinic = dot(filters.yz, filters.yz) < .5 ? (1. - filters.x) : orientation * orientation;
        float sampleIndex = clamp(magnitude * ${forceOptics.stressToRetardation / forceOptics.maxRetardationNm}, 0., 1.) * 511.;
        vec3 shifted = texture2D(michelLevyLUT, vec2((sampleIndex + .5) / 512., .5)).rgb;
        intensity += (isoclinic - filters.x) * shifted;
      }
  `;
  let fragment = `
    precision highp float;
    varying vec2 point;
    uniform vec4 loads[${maxLoads}];
    uniform int count;
    uniform bool deformDiscs;
    uniform float pixelRadius;
    uniform vec3 filters;
    uniform sampler2D michelLevyLUT;
    void main() {
      float coverage = clamp((.98 - length(point)) * pixelRadius + .5, 0., 1.);
      if (coverage > 0. && deformDiscs && dot(point, point) > .74) {
        for (int i = 0; i < ${maxLoads}; i++) {
          if (i >= count) break;
          vec2 boundary = loads[i].xy;
          float edge = length(boundary);
          if (edge > 0. && edge < (matId == 7 ? 1.02 : .999)) {
            // Depth follows the contact force, so a cushion that is only brushed
            // stays round and one carrying the pile flattens: a uniform bite on
            // every contact read as damage rather than elasticity.
            float contactForce = length(loads[i].zw);
            float flatten = matId == 7 ? clamp(.02 + .0065 * contactForce, .03, .22) : 0.;
            coverage = min(coverage, clamp((edge - flatten - dot(point, boundary) / edge) * pixelRadius + .5, 0., 1.));
          }
        }
      }
      if (coverage == 0.) discard;
      vec2 stress = vec2(0.);
      for (int i = 0; i < ${maxLoads}; i++) {
        if (i >= count) break;
        vec4 load = loads[i];
        vec2 d = point - load.xy;
        vec2 d2 = d*d;
        float a2 = clamp(.0025 + .0005 * length(load.zw), .0025, .055);
        if (deformDiscs) a2 = max(a2, 1. - dot(load.xy, load.xy));
        float ds = d2.x + d2.y + a2;
        float w = dot(d, load.zw) / (ds*ds);
        stress += w * vec2(d2.x - d2.y, 2.*d.x*d.y);
      }
${color}
      gl_FragColor = vec4(coverage * sqrt(max(vec3(0.), intensity)), 1.);
    }`;
  if (batch) {
    vertex = '#version 300 es\n' + vertex.replace('attribute', 'layout(location=0) in')
      .replace('uniform vec4 rectangle;', `layout(location=1) in vec4 rectangle;
        layout(location=2) in vec3 info;
        flat out vec4 discInfo;
        flat out int matId;
        flat out int slot;`)
      .replace('varying highp', 'out highp')
      .replace('point = corner;', 'point = corner; float a2 = 2. * info.z; int packed = int(info.y); discInfo = vec4(abs(info.x), float(packed & 31), cos(a2), sin(a2)); slot = (packed >> 5) & 16383; matId = (packed >> 19) & 7;');
    fragment = '#version 300 es\n' + fragment.replace('varying vec2 point;', `in vec2 point;
        flat in vec4 discInfo;
        flat in int matId;
        flat in int slot;
        out vec4 outputColor;`)
      .replace(/uniform vec4 loads\[\d+\];/, 'uniform highp sampler2D loadTexture;')
      .replace('uniform int count;', '').replace('uniform float pixelRadius;', '')
      .replaceAll(' * pixelRadius', ' * discInfo.x')
      .replaceAll('i >= count', 'i >= int(discInfo.y)')
      .replace('vec2 boundary = loads[i].xy;', 'vec2 boundary = texelFetch(loadTexture, ivec2((slot & 15) * 16 + i, slot >> 4), 0).xy;')
      .replace('float contactForce = length(loads[i].zw);', 'float contactForce = length(texelFetch(loadTexture, ivec2((slot & 15) * 16 + i, slot >> 4), 0).zw);')
      .replace('vec4 load = loads[i];', 'vec4 load = texelFetch(loadTexture, ivec2((slot & 15) * 16 + i, slot >> 4), 0);')
      .replace('float a2 = clamp(.0025 + .0005 * length(load.zw), .0025, .055);', 'float a2 = clamp(.0025 + (matId == 7 ? .0016 : .0005) * length(load.zw), .0025, matId == 7 ? .12 : .055);')
      .replace('texture2D(', 'texture(')
      .replace('gl_FragColor', 'outputColor');
  }
  attach(program, gl.VERTEX_SHADER, vertex);
  attach(program, gl.FRAGMENT_SHADER, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.activeTexture(gl.TEXTURE2);
  const lutTexture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, lutTexture);
  gl.texImage2D(gl.TEXTURE_2D, 0, batch ? gl.RGBA8 : gl.RGBA, 512, 1, 0,
    gl.RGBA, gl.UNSIGNED_BYTE, forceOptics.michelLevyLUT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE0);
  function bindSpectrum(program) {
    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'michelLevyLUT'), 2);
  }
  bindSpectrum(program);
  const discVao = batch ? gl.createVertexArray() : null;

  if (batch) gl.bindVertexArray(discVao);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  const vertices = new Float32Array(16);
  for (let i = 0; i < 8; i++) {
    const angle = (i + .5) * Math.PI / 4;
    vertices[2*i] = Math.cos(angle) / Math.cos(Math.PI / 8);
    vertices[2*i+1] = Math.sin(angle) / Math.cos(Math.PI / 8);
  }
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, 'corner');
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const deformLocations = new Map();
  const uniform = Object.fromEntries(['rectangle','loads[0]','count','pixelRadius','filters','deformDiscs']
    .map(name => [name, gl.getUniformLocation(program, name)]));
  const instances = batch ? new Float32Array(maxDiscs * 7) : null;
  let instanceBuffer, loadTexture = null;
  if (batch) {
    loadTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, loadTexture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, loadTexWidth, loadTexHeight);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    instanceBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, instances.byteLength, gl.DYNAMIC_DRAW);
    for (const [name, size, offset] of [['rectangle', 4, 0], ['info', 3, 16]]) {
      const location = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 28, offset);
      gl.vertexAttribDivisor(location, 1);
    }
  }
  const atlas = batch ? createAtlas() : null;

  function createAtlas() {
    if (!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return null;
    const tile = maxDiscs > 2048 ? 16 : maxDiscs > 500 ? 32 : 48;
    const columns = maxDiscs > 2048 ? 128 : 32;
    const width = tile * columns;
    const height = tile * Math.ceil(maxDiscs / columns);
    if (Math.max(width,height) > gl.getParameter(gl.MAX_TEXTURE_SIZE)) return null;
    const sceneBackground = `
      uniform vec4 camera;
      uniform vec2 sceneSize;
      uniform vec4 bounds;
      uniform vec3 filters;
      vec2 worldPoint() {
        return (vec2(gl_FragCoord.x, sceneSize.y - gl_FragCoord.y) - camera.zw) / camera.xy;
      }
      vec3 trayColor(vec2 world) {
        vec3 surround = vec3(15., 19., 18.) / 255.;
        if (world.x < bounds.w || world.x > bounds.x || world.y > bounds.y || world.y < bounds.z) return surround;
        float w = max(.1, bounds.x - bounds.w);
        float h = max(.1, bounds.y - bounds.z);
        vec2 uv = vec2((world.x - bounds.w) / w, clamp((world.y - bounds.z) / h, 0., 1.));
        // Soft studio polariscope diffuser lamp + polarizer-coupled bright-field lift.
        vec2 centered = (uv - vec2(.5, .56)) * vec2(1.15, 1.35);
        float lamp = exp(-dot(centered, centered) * 1.45);
        float vertical = .86 + .22 * (1. - uv.y);
        vec3 darkField = mix(vec3(20., 28., 28.), vec3(44., 62., 60.), lamp * vertical) / 255.;
        vec3 brightField = mix(vec3(74., 86., 82.), vec3(122., 136., 128.), lamp) / 255.;
        vec3 base = mix(darkField, brightField, filters.x * .58);
        // Subtle etched optical calibration grid (major 1.0u lines, minor 0.25u hairlines, crosshairs).
        vec2 majorCell = abs(fract(world + .5) - .5);
        float majorLine = 1. - smoothstep(.008, .022, min(majorCell.x, majorCell.y));
        vec2 minorCell = abs(fract(world * 4. + .5) - .5);
        float minorLine = 1. - smoothstep(.022, .055, min(minorCell.x, minorCell.y));
        float crossMark = majorLine * (1. - smoothstep(.09, .14, max(majorCell.x, majorCell.y)));
        vec3 lineTint = mix(vec3(96., 128., 122.) / 255., vec3(42., 54., 50.) / 255., filters.x * .55);
        base = mix(base, lineTint, minorLine * .09 + majorLine * .20 + crossMark * .28);
        // Subtle top-to-bottom optical diffuser rim vignette inside the cell walls.
        float wallShadow = smoothstep(0., .38, world.x - bounds.w) * smoothstep(0., .38, bounds.x - world.x)
          * smoothstep(0., .32, bounds.y - world.y);
        return base * (.84 + .16 * wallShadow);
      }
    `;
    const field = gl.createProgram();
    const display = gl.createProgram();
    const background = gl.createProgram();
    const blit = gl.createProgram();
    const fullScreenVs = `#version 300 es
      void main() {
        vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
        gl_Position = vec4(p * 2. - 1., 0., 1.);
      }`;
    const begin = fragment.indexOf('      float coverage');
    const beginStress = fragment.indexOf('      vec2 stress');
    const endStress = fragment.indexOf('      float magnitude');
    const fieldFragment = fragment.slice(0, begin) + '      if (dot(point, point) > 1.15) discard;\n' +
      fragment.slice(beginStress, endStress) + 'outputColor = vec4(stress, 0., 1.); }';
    const atlasSample = `
        vec2 tileOrigin = vec2(float(slot % ${columns}), float(slot / ${columns})) * ${tile}.;
        vec2 local = clamp((point * .5 + .5) * ${tile}., vec2(.5), vec2(${tile - .5}));
        vec2 stress = !lens || discInfo.y == 0. ? vec2(0.) :
          texture(stressTexture, (tileOrigin + local) / vec2(${width}., ${height}.)).rg;`;
    const displayFragment = fragment.slice(0, beginStress)
      .replace('(.98 - length(point))', '(1. - length(point))')
      .replace('uniform highp sampler2D loadTexture;', `uniform highp sampler2D loadTexture;
        uniform highp sampler2D stressTexture;
        uniform sampler2D backdropTexture;
        uniform sampler2D solidSurfaceTexture;
        uniform vec3 solidSurfaceLayout;
        uniform vec4 camera;
        uniform vec2 sceneSize;
        uniform vec4 bounds;
        uniform bool scene;
        uniform bool lens;
        uniform float shimmerTime;`) + `
${atlasSample}
        ${color.replace('texture2D(', 'texture(')}
        vec3 light = lens ? sqrt(max(vec3(0.), intensity)) : vec3(0.);
        if (lens && solidSurfaceLayout.z > 0. && matId != 2 && matId != 3) {
          int cols = int(solidSurfaceLayout.x);
          vec2 cell = vec2(float(slot % cols), float(slot / cols));
          vec2 local = (point / solidSurfaceLayout.z + 1.) * .5;
          vec4 solidLight = texture(solidSurfaceTexture, (cell + local) / solidSurfaceLayout.xy);
          light = mix(light, pow(max(vec3(0.), solidLight.rgb), vec3(1.36)), solidLight.a);
        }
        float radius = length(point);
        float stressCoverage = clamp((.98 - radius) * discInfo.x + .5, 0., 1.);
        if (scene) {
          // A flattened contact is a pressed glass edge, not a bite: give the cut
          // band the same rim shading the round edge gets, so it reads as contact.
          float bevel = max(clamp((radius - .905) / .095, 0., 1.), clamp((1. - coverage) * 3., 0., .85));
          // Single hardware-bilinear tap into cached optical-bench FBO (zero per-pixel procedural grid ALU).
          vec2 pxShift = point * ((.075 + .36 * bevel * bevel) * discInfo.x);
          vec3 through = texture(backdropTexture, (gl_FragCoord.xy + vec2(-pxShift.x, pxShift.y)) / sceneSize).rgb;
          // Dark glass: an unloaded disc should recede, so the chains carry the light.
          vec3 glass = through * .62 + vec3(6., 10., 11.) / 255.;
          if (matId == 1) {
            // Subtle smoked-amber optical glass tint for stones lifted in the previous attempt.
            glass = glass * vec3(1.14, .93, .85) + vec3(24., 11., 5.) / 255.;
          } else if (matId == 2) {
            // Heavy brushed-brass ballast: machined lathe sheen + warm gold optical absorption.
            float lathe = sin(radius * 42.) * .016 * smoothstep(.18, .88, radius);
            float dirSpec = clamp(.55 - .45 * (point.x * .7 + point.y * .7), 0., 1.);
            vec3 brass = mix(vec3(.24, .17, .06), vec3(.62, .46, .19), dirSpec) + lathe;
            // Brass is metal: the backdrop should not show through it. It was a 46/54
            // blend with the glass, which read as tinted perspex rather than ballast.
            glass = mix(glass * vec3(1.22, 1.02, .68), brass, .82 + .13 * smoothstep(.72, .94, radius));
          } else if (matId == 3) {
            // Machined fixed steel bolt anchor with recessed 6-sided hex socket.
            float dirSpec = clamp(.58 - .46 * (point.x * .65 + point.y * .75), 0., 1.);
            vec3 steel = mix(vec3(.13, .15, .14), vec3(.36, .40, .38), dirSpec);
            vec2 ap = abs(point);
            float hexDist = max(ap.x, ap.x * .5 + ap.y * .866025);
            float hexRecess = 1. - smoothstep(.36, .42, hexDist);
            float hexBevel = smoothstep(.35, .41, hexDist) * (1. - smoothstep(.41, .48, hexDist));
            steel = mix(steel, vec3(.05, .06, .06), hexRecess * .85) + hexBevel * .18;
            glass = steel;
          } else if (matId == 4) {
            // Luminous amber-gold rescue crystal glowing softly from within.
            float core = exp(-radius * radius * 2.2);
            glass = glass * vec3(1.25, 1.05, .58) + vec3(.32, .20, .03) * (.45 + .75 * core);
          } else if (matId == 5) {
            // Subtle breathing mint-teal internal caustic on the safest L1 stone.
            glass += vec3(.04, .12, .09) * smoothstep(.35, .94, radius);
          } else if (matId == 6) {
            // Overloaded keystone carrying >70% arch thrust: birefringent micro-shimmer.
            float pulse = .5 + .5 * sin(shimmerTime * 8.5 + radius * 14.0);
            float rimBand = smoothstep(.62, .96, radius);
            glass += mix(vec3(.09, .05, .02), vec3(.16, .11, .04), pulse) * rimBand;
          } else if (matId == 7) {
            // Soft opal-silicone elastomer disc: pearlescent cyan-opal sheen & 3x wider Hertzian contact lobes.
            float cushion = smoothstep(.15, .95, radius);
            glass = glass * vec3(.86, 1.14, 1.18) + vec3(.04, .11, .13) * (.45 + .55 * cushion);
          }
          if (bevel > 0.) {
            float tilt = bevel * 1.42;
            float nz = cos(tilt);
            vec2 reflected = point * (2. * nz * sin(tilt) / max(.001, radius));
            float worldX = (gl_FragCoord.x - camera.z) / camera.x;
            float lightBand = (clamp((worldX - bounds.w) / max(.1, bounds.x - bounds.w), 0., 1.) - .5) * .2;
            vec2 strip = vec2(reflected.x + .32 * reflected.y + .48 + lightBand, reflected.y + .55);
            vec2 bounce = reflected - vec2(.35,.67);
            float f1 = 1. - nz;
            float f2 = f1 * f1;
            float brightness = 30. + 178. * exp(-dot(strip*strip, vec2(47.62,2.273)))
              + 76. * exp(-dot(bounce*bounce,vec2(5.,12.5))) + 58. * (.04 + .96 * f2 * f2 * f1);
            vec3 edgeDye = matId == 1 ? vec3(52., 24., 10.)
              : (matId == 2 || matId == 4) ? vec3(88., 62., 16.)
              : matId == 3 ? vec3(24., 28., 26.)
              : vec3(4., 44., 36.);
            vec3 rimColor = (vec3(brightness) + edgeDye * bevel*(1.-bevel)) / 255.;
            if (matId == 1) rimColor *= vec3(1.06, .95, .88);
            else if (matId == 2 || matId == 4) rimColor *= vec3(1.18, 1.02, .72);
            else if (matId == 3) rimColor *= vec3(.72, .76, .74);
            glass = mix(glass, rimColor, .35 + .65 * sqrt(bevel));
          }
          // Double-angle identity with cos(2a)/sin(2a) hoisted to vertex shader: zero per-pixel trig.
          vec2 p2 = point * point;
          float grain = .014 * ((p2.x - p2.y) * discInfo.z + 2. * point.x * point.y * discInfo.w)
            / max(.001, p2.x + p2.y) * smoothstep(.2, .9, radius);
          // Subtle inner caustic rim so unstressed translucent discs pop crisply against the stage.
          float innerRim = smoothstep(.78, .96, radius) * (1. - bevel) * .065;
          vec3 rimTint = matId == 1 ? vec3(1.22, .88, .66)
            : (matId == 2 || matId == 4) ? vec3(1.45, 1.15, .55)
            : matId == 5 ? vec3(.75, 1.45, 1.18)
            : vec3(.85, 1., 1.05);
          vec3 body = glass + grain + innerRim * rimTint;
          if (matId != 3) body += light * stressCoverage * (1. - body);
          // Skip unrefracted backdrop tap on the ~90% opaque interior fragments.
          if (coverage < 1.) {
            vec3 bg = texelFetch(backdropTexture, clamp(ivec2(gl_FragCoord.xy), ivec2(0), ivec2(sceneSize) - 1), 0).rgb;
            outputColor = vec4(mix(bg, body, coverage), 1.);
          } else {
            outputColor = vec4(body, 1.);
          }
        } else {
          outputColor = vec4(stressCoverage * light, 1.);
        }
      }`;
    attach(field, gl.VERTEX_SHADER, vertex);
    attach(field, gl.FRAGMENT_SHADER, fieldFragment);
    gl.linkProgram(field);
    attach(display, gl.VERTEX_SHADER, vertex);
    attach(display, gl.FRAGMENT_SHADER, displayFragment);
    gl.linkProgram(display);
    attach(background, gl.VERTEX_SHADER, fullScreenVs);
    attach(background, gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      ${sceneBackground}
      out vec4 outputColor;
      void main() { outputColor = vec4(trayColor(worldPoint()),1.); }`);
    gl.linkProgram(background);
    attach(blit, gl.VERTEX_SHADER, fullScreenVs);
    attach(blit, gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      uniform sampler2D backdropTexture;
      out vec4 outputColor;
      void main() { outputColor = texelFetch(backdropTexture, ivec2(gl_FragCoord.xy), 0); }`);
    gl.linkProgram(blit);
    const direct = gl.createProgram();
    const directFragment = displayFragment.replace('uniform highp sampler2D stressTexture;', '')
      .replace(atlasSample, fragment.slice(beginStress, endStress).replace('if (i >=', 'if (!lens || i >='));
    attach(direct, gl.VERTEX_SHADER, vertex);
    attach(direct, gl.FRAGMENT_SHADER, directFragment);
    gl.linkProgram(direct);
    const directReady = gl.getProgramParameter(direct, gl.LINK_STATUS);
    const backgroundReady = gl.getProgramParameter(background, gl.LINK_STATUS) && gl.getProgramParameter(blit, gl.LINK_STATUS);

    if (!gl.getProgramParameter(field, gl.LINK_STATUS) || !gl.getProgramParameter(display, gl.LINK_STATUS)) return null;

    gl.activeTexture(gl.TEXTURE1);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG16F, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const ready = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    if (!ready) {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteProgram(field);
      gl.deleteProgram(display);
      return null;
    }

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 28, 16);
    gl.vertexAttribDivisor(2, 1);
    if (backgroundReady) {
      gl.useProgram(blit);
      gl.uniform1i(gl.getUniformLocation(blit, 'backdropTexture'), 3);
    }
    if (directReady) {
      bindSpectrum(direct);
      gl.uniform1i(gl.getUniformLocation(direct, 'backdropTexture'), 3);
      gl.uniform1i(gl.getUniformLocation(direct, 'solidSurfaceTexture'), 4);
    }
    // A complete fallback binding keeps the shared shader valid without a solid surface.
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, lutTexture);
    gl.activeTexture(gl.TEXTURE0);
    bindSpectrum(display);
    gl.uniform1i(gl.getUniformLocation(display, 'loadTexture'), 0);
    gl.uniform1i(gl.getUniformLocation(display, 'stressTexture'), 1);
    gl.uniform1i(gl.getUniformLocation(display, 'backdropTexture'), 3);
    gl.uniform1i(gl.getUniformLocation(display, 'solidSurfaceTexture'), 4);
    function sceneUniforms(p, includeFilters = false) {
      const names = includeFilters ? ['camera', 'sceneSize', 'bounds', 'filters'] : ['camera', 'sceneSize', 'bounds'];
      return names.map(name => gl.getUniformLocation(p, name));
    }
    return {
      field, display, direct: directReady ? direct : null, vao, quad, texture, framebuffer, width, height, tile, columns,
      scene: backgroundReady ? {
        program: background, blit, vao: gl.createVertexArray(),
        backgroundUniforms: sceneUniforms(background, true), displayUniforms: sceneUniforms(display),
        fbo: gl.createFramebuffer(), texture: null, w: 0, h: 0, key: ''
      } : null,
      directUniforms: directReady ? {
        scene: gl.getUniformLocation(direct, 'scene'),
        lens: gl.getUniformLocation(direct, 'lens'),
        filters: gl.getUniformLocation(direct, 'filters'),
        shimmerTime: gl.getUniformLocation(direct, 'shimmerTime'),
        geometry: sceneUniforms(direct)
      } : null,
      solidDisplay: gl.getUniformLocation(display, 'solidSurfaceLayout'),
      solidDirect: directReady ? gl.getUniformLocation(direct, 'solidSurfaceLayout') : null,
      showScene: gl.getUniformLocation(display, 'scene'),
      showLens: gl.getUniformLocation(display, 'lens'),
      deformField: gl.getUniformLocation(field, 'deformDiscs'),
      deformDisplay: gl.getUniformLocation(display, 'deformDiscs'),
      deformDirect: directReady ? gl.getUniformLocation(direct, 'deformDiscs') : null,
      filters: gl.getUniformLocation(display, 'filters'),
      shimmerTime: gl.getUniformLocation(display, 'shimmerTime'),
      previousLoads: new Float32Array(maxDiscs * maxLoads * 4),
      previousCounts: new Uint8Array(maxDiscs),
      previousMat: new Uint8Array(maxDiscs).fill(255)
    };
  }

  // One definition of a disc's material, shared by the atlas and direct paths. The
  // atlas used to carry only the elastomer bit, so every brass, pinned and target disc
  // was rendered as glass there — a translucent brass disc.
  function staticMaterialId(disk) {
    if (disk.pinned) return 3;
    if (disk.isTarget) return 4;
    if (disk.heavy) return 2;
    if (disk.soft) return 7;
    return 0;
  }

  function updateAtlas({ disks, diskLoads, loadCounts, realisticDisks }, pixelsPerArea, moving) {
    let count = 0, minSlot = maxDiscs, maxSlot = -1, screenFragments = 0;
    let pending = false;
    for (const disk of disks) {
      const slot = disk.slot;
      const loads = loadCounts[slot];
      if (disk.hidden || !loads) {
        atlas.previousCounts[slot] = 0;
        continue;
      }
      screenFragments += Math.PI * disk.radius * disk.radius * pixelsPerArea;
      const start = slot * maxLoads * 4;
      const mat = staticMaterialId(disk);
      let changed = loads !== atlas.previousCounts[slot] || mat !== atlas.previousMat[slot];
      if (!changed) {
        for (let i = start; i < start + loads * 4; i++) {
          if (Math.abs(diskLoads[i] - atlas.previousLoads[i]) > .02) { changed = true; break; }
        }
      }
      if (!changed) continue;
      if (!moving && !forceAtlas && atlas.direct && count >= 192) {
        pending = true;
        continue;
      }
      const offset = count++ * 7;
      instances[offset] = 2 * ((slot % atlas.columns + .5) * atlas.tile / atlas.width) - 1;
      instances[offset+1] = 2 * ((Math.floor(slot / atlas.columns) + .5) * atlas.tile / atlas.height) - 1;
      instances[offset+2] = atlas.tile / atlas.width;
      instances[offset+3] = atlas.tile / atlas.height;
      instances[offset+4] = 0;
      instances[offset+5] = staticMaterialId(disk) * 524288 + slot * 32 + loads;
      minSlot = Math.min(minSlot, slot);
      maxSlot = Math.max(maxSlot, slot);
    }
    if (!count) return true;
    if (!forceAtlas && moving && atlas.direct && count * atlas.tile * atlas.tile > screenFragments) return false;
    for (let i = 0; i < count; i++) {
      const encoded = instances[i * 7 + 5];
      const slot = (encoded >> 5) & 16383, loads = encoded & 31;
      atlas.previousCounts[slot] = loads;
      atlas.previousMat[slot] = (encoded >> 19) & 7;
      const start = slot * maxLoads * 4;
      for (let k = start; k < start + loads * 4; k++) atlas.previousLoads[k] = diskLoads[k];
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, atlas.framebuffer);
    gl.viewport(0, 0, atlas.width, atlas.height);
    gl.useProgram(atlas.field);
    gl.uniform1i(atlas.deformField, Number(Boolean(realisticDisks)));
    gl.bindVertexArray(atlas.vao);
    const minRow = minSlot >> 4, maxRow = maxSlot >> 4;
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, minRow, loadTexWidth, maxRow - minRow + 1,
      gl.RGBA, gl.FLOAT, diskLoads, minRow * loadTexWidth * 4);
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, instances, 0, count * 7);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, viewportWidth, viewportHeight);
    render.pending = pending;
    return !pending;
  }

  const timer = batch ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
  const gpuQueries = [];
  function takeGpuTimes() {
    if (!timer) return [];
    const disjoint = gl.getParameter(timer.GPU_DISJOINT_EXT);
    const times = [];
    while (gpuQueries.length && (disjoint || gl.getQueryParameter(gpuQueries[0], gl.QUERY_RESULT_AVAILABLE))) {
      const query = gpuQueries.shift();
      if (!disjoint) times.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
    }
    return times;
  }

  let forceAtlas = false;
  let viewportWidth = 0, viewportHeight = 0;
  function render(ctx, experiment, filters, sx, sy, ox, oy, resolution = 1, scene = null) {
    const { disks, diskLoads, loadCounts } = experiment;
    if (gl.isContextLost() || (batch && disks.length > maxDiscs)) return false;
    const { width, height } = ctx.canvas;
    const pixelWidth = Math.max(1, Math.round(width * resolution));
    const pixelHeight = Math.max(1, Math.round(height * resolution));
    if (viewportWidth !== pixelWidth || viewportHeight !== pixelHeight) {
      canvas.width = viewportWidth = pixelWidth;
      canvas.height = viewportHeight = pixelHeight;
      gl.viewport(0, 0, pixelWidth, pixelHeight);
    }
    const sceneActive = Boolean(atlas?.scene && scene);
    const lens = scene?.lens ?? true;
    const query = timer && scene?.mode && gpuQueries.length < 20 ? gl.createQuery() : null;
    if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    render.pending = false;
    forceAtlas = scene?.mode === 'Atlas';
    let preferDirect = false;
    if (atlas && atlas.direct && !forceAtlas && lens && disks.length <= 360) {
      const scalePx = Math.min(sx, sy) * resolution;
      const limitR = atlas.tile * .72;
      for (let k = 0; k < disks.length; k++) {
        const d = disks[k];
        if (!d.hidden && loadCounts[d.slot] && d.radius * scalePx > limitR) { preferDirect = true; break; }
      }
    }
    const atlasMode = atlas && (!lens || (!preferDirect && (scene?.mode !== 'Direct' || !atlas.direct) && updateAtlas(experiment, sx * sy * resolution * resolution, scene?.moving)));
    if (sceneActive) {
      const sc = atlas.scene;
      if (sc.w !== pixelWidth || sc.h !== pixelHeight) {
        if (sc.texture) gl.deleteTexture(sc.texture);
        gl.activeTexture(gl.TEXTURE3);
        sc.texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, sc.texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, pixelWidth, pixelHeight);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, sc.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sc.texture, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.activeTexture(gl.TEXTURE0);
        sc.w = pixelWidth; sc.h = pixelHeight; sc.key = '';
      }
      const bgBase = lens ? filters.baseline : .85;
      const bLeft = scene.left ?? .67;
      const nextKey = `${pixelWidth},${pixelHeight},${(sx*resolution).toFixed(3)},${(sy*resolution).toFixed(3)},${(ox*resolution).toFixed(2)},${(oy*resolution).toFixed(2)},${bLeft.toFixed(4)},${scene.right.toFixed(4)},${scene.floor.toFixed(3)},${(scene.top ?? -1e4).toFixed(3)},${bgBase.toFixed(4)}`;
      if (nextKey !== sc.key) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sc.fbo);
        gl.viewport(0, 0, pixelWidth, pixelHeight);
        gl.useProgram(sc.program);
        gl.bindVertexArray(sc.vao);
        setSceneUniforms(sc.backgroundUniforms);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        sc.key = nextKey;
      }
      // Driver-safe single-tap full-screen blit (avoids RGBA8->RGB8 blitFramebuffer glitches on Intel Mesa).
      gl.useProgram(sc.blit);
      gl.bindVertexArray(sc.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else gl.clear(gl.COLOR_BUFFER_BIT);
    const activeProgram = atlasMode ? atlas.display : atlas?.direct || program;
    gl.useProgram(activeProgram);
    // uniform1i lands on the *current* program: look the location up per program
    // instead of guessing which one has the deform uniform.
    let deformLoc = deformLocations.get(activeProgram);
    if (deformLoc === undefined) {
      deformLoc = gl.getUniformLocation(activeProgram, 'deformDiscs');
      deformLocations.set(activeProgram, deformLoc);
    }
    if (deformLoc) gl.uniform1i(deformLoc, Number(Boolean(experiment.realisticDisks)));
    // Test hook: a uniform that lands on the wrong program (or nowhere, because the
    // location came back null) looks exactly like a shader that ignores the flag.
    // Exposes what was actually bound so the e2e can assert it rather than eyeball pixels.
    if (typeof window !== 'undefined' && window.__deformProbe) {
      window.__deformProbe({
        path: atlasMode ? 'atlas' : atlas?.direct ? 'direct' : 'program',
        found: Boolean(deformLoc),
        value: deformLoc ? Number(Boolean(experiment.realisticDisks)) : null,
        // Read it back from the program: a uniform written to a location that
        // belongs to another program leaves this at 0, which is the whole bug.
        // getUniform returns a bare value for a plain bool on some drivers and a
        // one-element array on others; normalise both, or the assertion reads null
        // and a flaky test is born.
        read: deformLoc ? ((v) => {
          const raw = (v && typeof v === 'object' && typeof v.length === 'number') ? v[0] : v;
          if (typeof raw === 'boolean') return raw ? 1 : 0;
          return typeof raw === 'number' ? raw : null;
        })(gl.getUniform(activeProgram, deformLoc)) : null
      });
    }
    if (atlasMode || atlas?.direct) {
      const solid = scene?.solidSurface;
      const solidUniform = atlasMode ? atlas.solidDisplay : atlas.solidDirect;
      if (solid && solid.canvas.height) {
        gl.activeTexture(gl.TEXTURE4);
        if (!atlas.solidTexture) {
          atlas.solidTexture = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, atlas.solidTexture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        if (atlas.solidRevision !== solid.revision) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, solid.canvas);
          atlas.solidRevision = solid.revision;
        }
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform3f(solidUniform, solid.columns, solid.rows, solid.extent);
      } else {
        gl.uniform3f(solidUniform, 1, 1, 0);
      }
      const controls = atlasMode ? { scene: atlas.showScene, lens: atlas.showLens, shimmerTime: atlas.shimmerTime, geometry: atlas.scene?.displayUniforms }
        : atlas.directUniforms;
      gl.uniform1i(controls.scene, Number(sceneActive));
      gl.uniform1i(controls.lens, Number(lens));
      if (controls.shimmerTime) gl.uniform1f(controls.shimmerTime, scene?.time ?? 0);
      if (sceneActive) setSceneUniforms(controls.geometry);
    }
    gl.uniform3f((atlasMode ? atlas.filters : atlas?.directUniforms?.filters) ?? uniform.filters, filters.baseline, filters.cos, filters.sin);
    drawDiscs();
    if (query) {
      gl.endQuery(timer.TIME_ELAPSED_EXT);
      gpuQueries.push(query);
    }
    if (layer) return true;
    ctx.save();
    ctx.setTransform(1,0,0,1,0,0);
    ctx.globalCompositeOperation = 'screen';
    ctx.drawImage(canvas,0,0,width,height);
    ctx.restore();
    return true;

    function setSceneUniforms([camera, size, bounds, bgFilters]) {
      gl.uniform4f(camera, sx*resolution, sy*resolution, ox*resolution, oy*resolution);
      gl.uniform2f(size, pixelWidth, pixelHeight);
      gl.uniform4f(bounds, scene.right, scene.floor, scene.top ?? -1e4, scene.left ?? .67);
      if (bgFilters) gl.uniform3f(bgFilters, lens ? filters.baseline : .85, filters.cos, filters.sin);
    }

    function drawDiscs() {
      let slot = 0, packedRows = 0;
      if (batch) gl.bindVertexArray(discVao);
      for (const disk of disks) {
        if (disk.hidden) continue;
        const count = loadCounts[disk.slot];
        if (!sceneActive && !count && filters.baseline < .002) continue;
        const {x,y} = disk.position || disk.body.getPosition();
        const r = disk.radius;
        const src = disk.slot * maxLoads * 4;
        const left = 2*(x*sx+ox)/width-1;
        const top = 1-2*(y*sy+oy)/height;
        const rx = 2*r*sx/width, ry = -2*r*sy/height;
        const arx = rx < 0 ? -rx : rx, ary = ry < 0 ? -ry : ry;
        if (left + arx < -1 || left - arx > 1 || top + ary < -1 || top - ary > 1) continue;
        const pixelRadius = Math.min(sx,sy)*r*resolution;
        if (batch) {
          let matId = staticMaterialId(disk);
          if (!matId && scene?.onboardingId === disk.id) matId = 5;
          else if (scene?.strainedIds?.has(disk.id)) matId = 6;
          else if (scene?.prevLifted?.has(disk.id)) matId = 1;
          const offset = slot++ * 7;
          instances[offset] = left;
          instances[offset+1] = top;
          instances[offset+2] = rx;
          instances[offset+3] = ry;
          instances[offset+4] = pixelRadius;
          instances[offset+5] = matId * 524288 + disk.slot * 32 + count;
          instances[offset+6] = disk.angle ?? 0;
          if (count) packedRows = Math.max(packedRows, disk.slot + 1);
        } else {
          if (count) gl.uniform4fv(uniform['loads[0]'], diskLoads.subarray(src, src + count * 4));
          gl.uniform1i(uniform.count, count);
          gl.uniform1f(uniform.pixelRadius, pixelRadius);
          gl.uniform4f(uniform.rectangle, left, top, rx, ry);
          gl.drawArrays(gl.TRIANGLE_FAN, 0, 8);
        }
      }
      if (batch && slot) {
        if ((!atlasMode || experiment.realisticDisks) && packedRows) {
          const uploadRows = Math.ceil(packedRows / loadRowsPerTile);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, loadTexWidth, uploadRows, gl.RGBA, gl.FLOAT, diskLoads);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, instances, 0, slot * 7);
        gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 8, slot);
      }
    }
  }
  render.dispose = () => {
    gl.deleteProgram(program);
    gl.deleteBuffer(buffer);
    gl.deleteTexture(lutTexture);
    if (loadTexture) gl.deleteTexture(loadTexture);
    if (instanceBuffer) gl.deleteBuffer(instanceBuffer);
    if (discVao) gl.deleteVertexArray(discVao);
    if (atlas) {
      gl.deleteProgram(atlas.field);
      gl.deleteProgram(atlas.display);
      if (atlas.direct) gl.deleteProgram(atlas.direct);
      if (atlas.solidTexture) gl.deleteTexture(atlas.solidTexture);
      if (atlas.scene) {
        gl.deleteProgram(atlas.scene.program);
        gl.deleteProgram(atlas.scene.blit);
        gl.deleteVertexArray(atlas.scene.vao);
        if (atlas.scene.texture) gl.deleteTexture(atlas.scene.texture);
        if (atlas.scene.fbo) gl.deleteFramebuffer(atlas.scene.fbo);
      }
      gl.deleteVertexArray(atlas.vao);
      gl.deleteBuffer(atlas.quad);
      gl.deleteTexture(atlas.texture);
      gl.deleteFramebuffer(atlas.framebuffer);
    }
  };
  // Lightweight WebGL2 Continuum FEM Triangle Renderer (Luminous Stress-Vision + Polariscope).
  let continuum = null;
  if (batch && atlas?.scene) {
    const cProg = gl.createProgram();
    const cVs = `#version 300 es
      layout(location=0) in vec2 aPos;
      layout(location=1) in vec4 aStress; // x: tension, y: compression, z: q, w: u
      layout(location=2) in float aMat;
      uniform vec4 camera;
      uniform vec2 sceneSize;
      out vec2 vWorld;
      out vec4 vStress;
      flat out float vMat;
      void main() {
        vWorld = aPos;
        vStress = aStress;
        vMat = aMat;
        vec2 px = aPos * camera.xy + camera.zw;
        vec2 ndc = vec2(px.x / sceneSize.x * 2.0 - 1.0, 1.0 - px.y / sceneSize.y * 2.0);
        gl_Position = vec4(ndc, 0.0, 1.0);
      }`;
    const cFs = `#version 300 es
      precision highp float;
      in vec2 vWorld;
      in vec4 vStress;
      flat in float vMat;
      uniform sampler2D backdropTexture;
      uniform sampler2D michelLevyLUT;
      uniform vec2 sceneSize;
      uniform vec3 filters;
      uniform float fractureLimit;
      uniform float polarBlend;
      uniform float opticalGain;
      uniform bool lens;
      out vec4 outputColor;
      void main() {
        vec3 bg = texelFetch(backdropTexture, clamp(ivec2(gl_FragCoord.xy), ivec2(0), ivec2(sceneSize) - 1), 0).rgb;
        if (vMat > 1.5 && vMat < 2.5) {
          // Machined heavy brass block (crown weight / counterweight).
          float sheen = 0.52 + 0.28 * sin(vWorld.x * 5.0 + vWorld.y * 3.0);
          vec3 brass = mix(vec3(0.26, 0.19, 0.07), vec3(0.66, 0.49, 0.20), sheen);
          outputColor = vec4(brass, 1.0);
          return;
        }
        if (vMat >= 2.5 && vMat < 3.5) {
          // Pinned machined dark-steel abutment block.
          float sheen = 0.50 + 0.25 * sin(vWorld.x * 4.0 - vWorld.y * 4.0);
          outputColor = vec4(mix(vec3(0.12, 0.15, 0.15), vec3(0.28, 0.33, 0.32), sheen), 1.0);
          return;
        }
        float gain = max(0.01, opticalGain);
        float tens = max(0.0, vStress.x) * gain;
        float comp = max(0.0, vStress.y) * gain;
        float tNorm = clamp(tens / max(1.0, fractureLimit), 0.0, 1.35);
        float cNorm = clamp(comp / max(1.0, fractureLimit * 1.45), 0.0, 1.25);
        // Backlit dark smoked glass matching the bowl-of-discs aesthetic.
        vec3 glass = bg * 1.14 + vec3(15.0, 24.0, 26.0) / 255.0;
        // Luminous principal-stress flow veins (gentle directional filaments).
        float rawMag = length(vStress.zw);
        float mag = rawMag * gain;
        float ang = rawMag > 0.05 ? 0.5 * atan(vStress.w, vStress.z) : 0.0;
        vec2 perp = vec2(-sin(ang), cos(ang));
        float vein = 0.78 + 0.22 * sin(dot(vWorld, perp) * 20.0);
        // Compression -> warm luminous amber/gold; Tension -> electric cyan/violet-white.
        vec3 compGlow = mix(vec3(0.75, 0.42, 0.06), vec3(1.0, 0.84, 0.36), clamp(cNorm, 0.0, 1.0)) * pow(clamp(cNorm * 1.35, 0.0, 1.15), 0.72) * vein;
        vec3 tensGlow = mix(vec3(0.08, 0.74, 1.0), vec3(0.92, 0.98, 1.0), clamp(tNorm * 0.95, 0.0, 1.0)) * pow(clamp(tNorm * 1.45, 0.0, 1.3), 0.75) * (0.9 + 0.15 * vein);
        vec3 visionLight = compGlow * 0.95 + tensGlow * 1.25;

        // Optional Michel-Levy polariscope blend when user turns the brass dial.
        vec3 polLight = vec3(filters.x);
        if (rawMag >= 0.1) {
          float orient = dot(vStress.zw, filters.yz) / rawMag;
          float isoc = dot(filters.yz, filters.yz) < 0.5 ? (1.0 - filters.x) : orient * orient;
          float sIdx = clamp(mag * 0.021, 0.0, 1.0) * 511.0;
          vec3 lut = texture(michelLevyLUT, vec2((sIdx + 0.5) / 512.0, 0.5)).rgb;
          polLight += (isoc - filters.x) * lut;
        }
        vec3 light = mix(visionLight, sqrt(max(vec3(0.0), polLight)), polarBlend);
        vec3 body = glass + (lens ? light * (1.0 - glass * 0.72) : vec3(0.0));
        outputColor = vec4(clamp(body, 0.0, 1.0), 1.0);
      }`;
    attach(cProg, gl.VERTEX_SHADER, cVs);
    attach(cProg, gl.FRAGMENT_SHADER, cFs);
    gl.linkProgram(cProg);
    if (gl.getProgramParameter(cProg, gl.LINK_STATUS)) {
      const cVao = gl.createVertexArray();
      const cVbo = gl.createBuffer();
      gl.bindVertexArray(cVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, cVbo);
      gl.bufferData(gl.ARRAY_BUFFER, 4096 * 7 * 4, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 8);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24);
      gl.useProgram(cProg);
      gl.uniform1i(gl.getUniformLocation(cProg, 'backdropTexture'), 3);
      gl.uniform1i(gl.getUniformLocation(cProg, 'michelLevyLUT'), 2);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
      continuum = {
        prog: cProg, vao: cVao, vbo: cVbo,
        verts: new Float32Array(4096 * 7),
        uCamera: gl.getUniformLocation(cProg, 'camera'),
        uSize: gl.getUniformLocation(cProg, 'sceneSize'),
        uFilters: gl.getUniformLocation(cProg, 'filters'),
        uFrac: gl.getUniformLocation(cProg, 'fractureLimit'),
        uPolar: gl.getUniformLocation(cProg, 'polarBlend'),
        uGain: gl.getUniformLocation(cProg, 'opticalGain'),
        uLens: gl.getUniformLocation(cProg, 'lens')
      };
    }
  }

  function renderContinuum(ctx, world, filters, sx, sy, ox, oy, resolution = 1, scene = null) {
    if (!continuum || !atlas?.scene || !layer) return false;
    const width = ctx.canvas.width, height = ctx.canvas.height;
    const pixelWidth = Math.max(1, Math.round(width * resolution));
    const pixelHeight = Math.max(1, Math.round(height * resolution));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    gl.viewport(0, 0, pixelWidth, pixelHeight);
    const sc = atlas.scene;
    if (sc.w !== pixelWidth || sc.h !== pixelHeight) {
      if (sc.texture) gl.deleteTexture(sc.texture);
      gl.activeTexture(gl.TEXTURE3);
      sc.texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, sc.texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, pixelWidth, pixelHeight);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, sc.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sc.texture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE0);
      sc.w = pixelWidth; sc.h = pixelHeight; sc.key = '';
    }
    const bLeft = scene?.left ?? .67, bRight = scene?.right ?? 11.33, bTop = scene?.top ?? -2.6, bFloor = scene?.floor ?? 7.75;
    const bgBase = filters.baseline;
    const nextKey = `c:${pixelWidth},${pixelHeight},${(sx*resolution).toFixed(3)},${(sy*resolution).toFixed(3)},${(ox*resolution).toFixed(2)},${(oy*resolution).toFixed(2)},${bLeft.toFixed(4)},${bRight.toFixed(4)},${bFloor.toFixed(3)},${bTop.toFixed(3)},${bgBase.toFixed(4)}`;
    if (nextKey !== sc.key) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, sc.fbo);
      gl.viewport(0, 0, pixelWidth, pixelHeight);
      gl.useProgram(sc.program);
      gl.bindVertexArray(sc.vao);
      const [uCam, uSz, uBnd, uFlt] = sc.backgroundUniforms;
      gl.uniform4f(uCam, sx * resolution, sy * resolution, ox * resolution, oy * resolution);
      gl.uniform2f(uSz, pixelWidth, pixelHeight);
      gl.uniform4f(uBnd, bRight, bFloor, bTop, bLeft);
      if (uFlt) gl.uniform3f(uFlt, bgBase, filters.cos, filters.sin);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      sc.key = nextKey;
    }
    gl.useProgram(sc.blit);
    gl.bindVertexArray(sc.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Pack all active FEM triangles into vertex buffer
    const wx = world.x, wy = world.y, triIdx = world.triIdx;
    const ns = world.nodeStress, np = world.nodePrincipal;
    let vCount = 0;
    const needed = world.triCount * 3 * 7;
    if (needed > continuum.verts.length) {
      continuum.verts = new Float32Array(needed * 2);
      gl.bindBuffer(gl.ARRAY_BUFFER, continuum.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, continuum.verts.byteLength, gl.DYNAMIC_DRAW);
    }
    const out = continuum.verts;
    for (const body of world.bodies) {
      if (body.removed) continue;
      const mat = body.matId || 0;
      for (let t = body.tStart; t < body.tStart + body.tCount; t++) {
        for (let k = 0; k < 3; k++) {
          const ni = triIdx[t * 3 + k];
          const o = vCount++ * 7;
          out[o] = wx[ni];
          out[o + 1] = wy[ni];
          out[o + 2] = np[ni * 2];
          out[o + 3] = np[ni * 2 + 1];
          out[o + 4] = ns[ni * 2];
          out[o + 5] = ns[ni * 2 + 1];
          out[o + 6] = mat;
        }
      }
    }
    if (vCount > 0) {
      gl.useProgram(continuum.prog);
      gl.bindVertexArray(continuum.vao);
      gl.uniform4f(continuum.uCamera, sx * resolution, sy * resolution, ox * resolution, oy * resolution);
      gl.uniform2f(continuum.uSize, pixelWidth, pixelHeight);
      gl.uniform3f(continuum.uFilters, filters.baseline, filters.cos, filters.sin);
      gl.uniform1f(continuum.uFrac, scene?.fractureLimit ?? 11.5);
      gl.uniform1f(continuum.uPolar, scene?.polarBlend ?? 0);
      gl.uniform1f(continuum.uGain, scene?.opticalGain ?? 1);
      gl.uniform1i(continuum.uLens, scene?.lens === false ? 0 : 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, continuum.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, out, 0, vCount * 7);
      gl.drawArrays(gl.TRIANGLES, 0, vCount);
    }
    return true;
  }

  render.renderContinuum = renderContinuum;
  render.takeGpuTimes = takeGpuTimes;
  render.hasStressAtlas = Boolean(atlas);
  render.supportsSolidSurface = Boolean(atlas?.scene);
  render.hasDirectScene = Boolean(atlas?.direct && atlas.scene);
  render.drawsScene = Boolean(atlas?.scene);
  return render;
}
