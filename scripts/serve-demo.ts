import { resolve } from "node:path";

const root = process.cwd();
const port = Number(process.env.PORT || 4173);

const server = Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    let pathname = url.pathname === "/" ? "/demo/index.html" : url.pathname;
    if (pathname.endsWith("/")) pathname += "index.html";
    const filePath = resolve(root, "." + pathname);
    if (!filePath.startsWith(root)) return new Response("Forbidden", { status: 403 });
    const file = Bun.file(filePath);
    if (!(await file.exists())) return new Response("Not found", { status: 404 });
    return new Response(file);
  },
});

console.log(`knit-cloth demo running at http://localhost:${server.port}/`);
