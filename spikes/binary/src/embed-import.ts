import a from "../static/app.css" with { type: "file" };
import i from "../static/index.html" with { type: "file" };
console.log(a, i, Bun.embeddedFiles.length, (await Bun.file(a).text()).trim());
