// test-only: stand-in for packages/cli/src/main.ts so build tests do not depend on the CLI track.
console.log(process.argv.includes("-v") ? "0.0.0-fixture" : "fixture cli");
