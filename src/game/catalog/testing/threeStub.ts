/**
 * Minimal universal stand-in for `three` in node tests (jest can't load the
 * ESM-only build with the project's test config). Every property is a
 * callable/constructible stub returning more stubs, so module-level code in
 * bike designs (new THREE.Color(), Vector3 maths…) evaluates harmlessly.
 * Only use it for tests that inspect data, never rendering.
 */
function stub(): unknown {
  const fn = function () {
    return stub();
  };
  return new Proxy(fn, {
    get(_t, key) {
      if (key === Symbol.toPrimitive) return () => 0;
      if (key === "then") return undefined;
      if (key === "__esModule") return true;
      return stub();
    },
    apply: () => stub(),
    construct: () => stub() as object,
  });
}

const THREE = stub();
export default THREE;
