(function() {
  if (typeof THREE === 'undefined') {
    setTimeout(arguments.callee, 50);
    return;
  }

  const containers = document.querySelectorAll('[data-liquid-ether]');
  
  containers.forEach(container => {
    if (!container) return;

    const width = container.offsetWidth;
    const height = container.offsetHeight;
    
      console.warn('Liquid Ether: Container sem dimensões');
      return;
    }

    const resolution = 0.5;
    const fboWidth = Math.round(width * resolution);
    const fboHeight = Math.round(height * resolution);
    const cellScale = new THREE.Vector2(1 / fboWidth, 1 / fboHeight);

    const floatType = isIOS ? THREE.HalfFloatType : THREE.FloatType;

    function createFBO() {
      return new THREE.WebGLRenderTarget(fboWidth, fboHeight, {
        type: floatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false
      });
    }

    const vel0 = createFBO();
    const vel1 = createFBO();
    const divFBO = createFBO();
    const pressure0 = createFBO();
    const pressure1 = createFBO();

    const colors = ['#5227FF', '#FF9FFC', '#B19EEF'];
    const paletteData = new Uint8Array(colors.length * 4);
    colors.forEach((hex, i) => {
      const color = new THREE.Color(hex);
      paletteData[i * 4] = color.r * 255;
      paletteData[i * 4 + 1] = color.g * 255;
      paletteData[i * 4 + 2] = color.b * 255;
      paletteData[i * 4 + 3] = 255;
    });
    const palette = new THREE.DataTexture(paletteData, colors.length, 1, THREE.RGBAFormat);
    palette.magFilter = THREE.LinearFilter;
    palette.needsUpdate = true;

    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
    renderer.setSize(width, height);
    renderer.setClearColor(0, 0);
    container.appendChild(renderer.domElement);

    const camera = new THREE.Camera();
    const geometry = new THREE.PlaneGeometry(2, 2);

    const vertexShader = `
      attribute vec3 position;
      varying vec2 vUv;
      void main() {
        vUv = position.xy * 0.5 + 0.5;
        gl_Position = vec4(position, 1.0);
      }
    `;

    const advectionShader = `
      precision highp float;
      uniform sampler2D uVel;
      uniform vec2 uPx;
      uniform vec2 uFboSize;
      varying vec2 vUv;
      void main() {
        vec2 ratio = max(uFboSize.x, uFboSize.y) / uFboSize;
        vec2 vel = texture2D(uVel, vUv).xy;
        vec2 back = vUv - vel * 0.016 * ratio;
        vec2 vel1 = texture2D(uVel, back).xy;
        vec2 forward = back + vel1 * 0.016 * ratio;
        vec2 error = forward - vUv;
        vec2 back2 = vUv - error * 0.5;
        vec2 vel2 = texture2D(uVel, back2).xy;
        vec2 back3 = back2 - vel2 * 0.016 * ratio;
        gl_FragColor = vec4(texture2D(uVel, back3).xy, 0, 0);
      }
    `;

    const forceShader = `
      precision highp float;
      uniform vec2 uForce;
      uniform vec2 uCenter;
      varying vec2 vUv;
      void main() {
        vec2 d = vUv - uCenter;
        float dist = 1.0 - min(length(d) * 10.0, 1.0);
        dist *= dist;
        gl_FragColor = vec4(uForce * dist, 0, 1);
      }
    `;

    const divergenceShader = `
      precision highp float;
      uniform sampler2D uVel;
      uniform vec2 uPx;
      varying vec2 vUv;
      void main() {
        float x0 = texture2D(uVel, vUv - vec2(uPx.x, 0)).x;
        float x1 = texture2D(uVel, vUv + vec2(uPx.x, 0)).x;
        float y0 = texture2D(uVel, vUv - vec2(0, uPx.y)).y;
        float y1 = texture2D(uVel, vUv + vec2(0, uPx.y)).y;
        gl_FragColor = vec4((x1 - x0 + y1 - y0) * 31.25);
      }
    `;

    const poissonShader = `
      precision highp float;
      uniform sampler2D uPressure;
      uniform sampler2D uDiv;
      uniform vec2 uPx;
      varying vec2 vUv;
      void main() {
        float p0 = texture2D(uPressure, vUv + vec2(uPx.x * 2.0, 0)).r;
        float p1 = texture2D(uPressure, vUv - vec2(uPx.x * 2.0, 0)).r;
        float p2 = texture2D(uPressure, vUv + vec2(0, uPx.y * 2.0)).r;
        float p3 = texture2D(uPressure, vUv - vec2(0, uPx.y * 2.0)).r;
        float d = texture2D(uDiv, vUv).r;
        gl_FragColor = vec4((p0 + p1 + p2 + p3) * 0.25 - d);
      }
    `;

    const pressureShader = `
      precision highp float;
      uniform sampler2D uPressure;
      uniform sampler2D uVel;
      uniform vec2 uPx;
      varying vec2 vUv;
      void main() {
        float p0 = texture2D(uPressure, vUv + vec2(uPx.x, 0)).r;
        float p1 = texture2D(uPressure, vUv - vec2(uPx.x, 0)).r;
        float p2 = texture2D(uPressure, vUv + vec2(0, uPx.y)).r;
        float p3 = texture2D(uPressure, vUv - vec2(0, uPx.y)).r;
        vec2 v = texture2D(uVel, vUv).xy;
        vec2 grad = vec2(p0 - p1, p2 - p3) * 0.5;
        gl_FragColor = vec4(v - grad * 0.016, 0, 1);
      }
    `;

    const colorShader = `
      precision highp float;
      uniform sampler2D uVel;
      uniform sampler2D uPalette;
      varying vec2 vUv;
      void main() {
        vec2 v = texture2D(uVel, vUv).xy;
        float len = clamp(length(v), 0.0, 1.0);
        vec3 c = texture2D(uPalette, vec2(len, 0.5)).rgb;
        gl_FragColor = vec4(c * len, len);
      }
    `;

    const advectionMat = new THREE.ShaderMaterial({
      vertexShader: vertexShader,
      fragmentShader: advectionShader,
      uniforms: {
        uVel: { value: vel0.texture },
        uPx: { value: cellScale },
        uFboSize: { value: new THREE.Vector2(fboWidth, fboHeight) }
      }
    });

    const forceMat = new THREE.ShaderMaterial({
      vertexShader: vertexShader,
      fragmentShader: forceShader,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uForce: { value: new THREE.Vector2(0, 0) },
        uCenter: { value: new THREE.Vector2(0.5, 0.5) }
      }
    });

    const divergenceMat = new THREE.ShaderMaterial({
      vertexShader: vertexShader,
      fragmentShader: divergenceShader,
      uniforms: {
        uVel: { value: vel1.texture },
        uPx: { value: cellScale }
      }
    });

    const poissonMat = new THREE.ShaderMaterial({
      vertexShader: vertexShader,
      fragmentShader: poissonShader,
      uniforms: {
        uPressure: { value: pressure0.texture },
        uDiv: { value: divFBO.texture },
        uPx: { value: cellScale }
      }
    });

    const pressureMat = new THREE.ShaderMaterial({
      vertexShader: vertexShader,
      fragmentShader: pressureShader,
      uniforms: {
        uPressure: { value: pressure1.texture },
        uVel: { value: vel1.texture },
        uPx: { value: cellScale }
      }
    });

    const colorMat = new THREE.ShaderMaterial({
      vertexShader: vertexShader,
      fragmentShader: colorShader,
      transparent: true,
      uniforms: {
        uVel: { value: vel0.texture },
        uPalette: { value: palette }
      }
    });

    const advectionScene = new THREE.Scene();
    advectionScene.add(new THREE.Mesh(geometry, advectionMat));

    const forceScene = new THREE.Scene();
    forceScene.add(new THREE.Mesh(geometry, forceMat));

    const divergenceScene = new THREE.Scene();
    divergenceScene.add(new THREE.Mesh(geometry, divergenceMat));

    const poissonScene = new THREE.Scene();
    poissonScene.add(new THREE.Mesh(geometry, poissonMat));

    const pressureScene = new THREE.Scene();
    pressureScene.add(new THREE.Mesh(geometry, pressureMat));

    const colorScene = new THREE.Scene();
    colorScene.add(new THREE.Mesh(geometry, colorMat));

    const mouse = {
      x: 0.5,
      y: 0.5,
      px: 0.5,
      py: 0.5,
      time: 0,
      isAuto: true,
      lastInteraction: 0
    };

    container.addEventListener('mousemove', (e) => {
      const rect = container.getBoundingClientRect();
      mouse.px = mouse.x;
      mouse.py = mouse.y;
      mouse.x = (e.clientX - rect.left) / rect.width;
      mouse.y = 1 - (e.clientY - rect.top) / rect.height;
      mouse.lastInteraction = Date.now();
      mouse.isAuto = false;
    });

    container.addEventListener('mouseleave', () => {
      setTimeout(() => {
        if (Date.now() - mouse.lastInteraction > 2000) {
          mouse.isAuto = true;
        }
      }, 2000);
    });

    function render() {
      mouse.time += 0.016;

      if (mouse.isAuto) {
        mouse.px = mouse.x;
        mouse.py = mouse.y;
        mouse.x = 0.5 + Math.sin(mouse.time * 0.5) * 0.3;
        mouse.y = 0.5 + Math.cos(mouse.time * 0.3) * 0.3;
      }

      const dx = (mouse.x - mouse.px) * 20;
      const dy = (mouse.y - mouse.py) * 20;

      renderer.setRenderTarget(vel1);
      renderer.render(advectionScene, camera);

      forceMat.uniforms.uForce.value.set(dx, dy);
      forceMat.uniforms.uCenter.value.set(mouse.x, mouse.y);
      renderer.setRenderTarget(vel1);
      renderer.render(forceScene, camera);

      renderer.setRenderTarget(divFBO);
      renderer.render(divergenceScene, camera);

      for (let i = 0; i < 20; i++) {
        const pIn = i % 2 ? pressure1 : pressure0;
        const pOut = i % 2 ? pressure0 : pressure1;
        poissonMat.uniforms.uPressure.value = pIn.texture;
        renderer.setRenderTarget(pOut);
        renderer.render(poissonScene, camera);
      }

      pressureMat.uniforms.uPressure.value = pressure0.texture;
      renderer.setRenderTarget(vel0);
      renderer.render(pressureScene, camera);

      renderer.setRenderTarget(null);
      renderer.render(colorScene, camera);

      requestAnimationFrame(render);
    }

    render();
    console.log('✅ Liquid Ether iniciado!');
  });
})();
