module.exports = {
  hooks: {
    readPackage(pkg) {
      // The A2UI renderer already depends on Zod 3. Keep that private copy
      // instead of resolving its duplicate peer to the app's Zod 4.
      if (pkg.name === "@a2ui/react" && pkg.version === "0.17.0") {
        const { zod: _privateZod, ...peerDependencies } = pkg.peerDependencies;
        return { ...pkg, peerDependencies };
      }
      return pkg;
    },
  },
};
