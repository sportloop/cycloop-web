/** Game tests without a DOM: `npx jest -c jest.node.config.js src/game`. */
module.exports = {
  testEnvironment: "node",
  // three's addons (three/examples/jsm) are ES modules: transform them and three itself (one copy of three).
  moduleNameMapper: { "^three$": "<rootDir>/node_modules/three/build/three.module.js" },
  transformIgnorePatterns: ["/node_modules/(?!three/)"],
  transform: {
    "^.+\\.tsx?$": ["ts-jest", { isolatedModules: true, diagnostics: false, tsconfig: { jsx: "react-jsx", esModuleInterop: true } }],
    "^.+\\.js$": ["ts-jest", { isolatedModules: true, diagnostics: false, tsconfig: { allowJs: true, esModuleInterop: true } }],
  },
};
