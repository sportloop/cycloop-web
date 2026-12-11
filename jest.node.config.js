/** Game tests without a DOM: `npx jest -c jest.node.config.js src/game`. */
module.exports = {
  testEnvironment: "node",
  transform: { "^.+\\.tsx?$": ["ts-jest", { isolatedModules: true, diagnostics: false, tsconfig: { jsx: "react-jsx", esModuleInterop: true } }] },
};
