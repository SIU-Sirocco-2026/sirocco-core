// SPDX-License-Identifier: Apache-2.0
import * as THREE from './vendor/three.module.js';

export function createTopology(canvas, host) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }); }
  catch { return () => {}; }
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-5.3, 5.3, 2.5, -2.5, .1, 50);
  camera.position.set(0, 4.1, 12);
  camera.lookAt(0, 0, 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  const light = new THREE.DirectionalLight(0xc6e4ff, 2.3);
  light.position.set(-2.5, 5, 4);
  scene.add(light, new THREE.HemisphereLight(0xd0f1ff, 0x1b426d, 2.5));

  const shapes = [new THREE.BoxGeometry(1.3, 1.03, .55),
    new THREE.OctahedronGeometry(.86), new THREE.IcosahedronGeometry(.78)];
  const positions = [-3.2, 0, 3.2];
  const nodes = shapes.map((shape, index) => {
    const node = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({
      color: 0x3d7caf, roughness: .55, metalness: .12, transparent: true, opacity: .94,
    }));
    node.rotation.set(.15, -.28, index === 0 ? -.1 : .1);
    node.position.x = positions[index];
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(shape), new THREE.LineBasicMaterial({
      color: 0xa6dcff, transparent: true, opacity: .78,
    }));
    node.add(edges);
    scene.add(node);
    return node;
  });
  const track = new THREE.Line(new THREE.BufferGeometry().setFromPoints(positions.map(x => new THREE.Vector3(x, 0, 0))),
    new THREE.LineBasicMaterial({ color: 0x6d9bc8, transparent: true, opacity: .8 }));
  const pulse = new THREE.Mesh(new THREE.SphereGeometry(.105, 12, 8), new THREE.MeshBasicMaterial({ color: 0xadf7e4 }));
  pulse.visible = false;
  scene.add(track, pulse);

  let frame = 0;
  let disposed = false;
  let currentStage;
  let currentStatus;
  function resize() {
    if (disposed) return;
    const { width, height } = host.getBoundingClientRect();
    if (!width || !height) return;
    const halfY = 5.3 * height / width;
    camera.top = halfY;
    camera.bottom = -halfY;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    renderer.render(scene, camera);
  }
  function update(stage, status) {
    if (disposed || (stage === currentStage && status === currentStatus)) return;
    currentStage = stage;
    currentStatus = status;
    cancelAnimationFrame(frame);
    const complete = status === 'passed';
    nodes.forEach((node, index) => node.material.color.setHex(complete ? 0x52b9a4
      : status === 'failed' && index === 1 ? 0xd57582 : index === stage ? 0x81bef3 : 0x3d7caf));
    pulse.position.x = positions[stage];
    pulse.visible = !complete && status !== 'failed';
    const from = positions[Math.max(0, stage - 1)];
    const start = performance.now();
    const animate = now => {
      const t = Math.min(1, (now - start) / 480);
      pulse.position.x = THREE.MathUtils.lerp(from, positions[stage], 1 - (1 - t) ** 4);
      renderer.render(scene, camera);
      if (t < 1 && pulse.visible) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
    scene.traverse(object => {
      object.geometry?.dispose();
      object.material?.dispose();
    });
    renderer.dispose();
    delete host.dataset.webgl;
  }

  host.dataset.webgl = '';
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  canvas.addEventListener('webglcontextlost', dispose, { once: true });
  window.addEventListener('pagehide', event => { if (!event.persisted) dispose(); });
  resize();
  return update;
}
