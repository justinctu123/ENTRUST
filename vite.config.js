import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        about: resolve(import.meta.dirname, "about.html"),
        gallery: resolve(import.meta.dirname, "gallery.html"),
        admin: resolve(import.meta.dirname, "admin.html"),
        exhibition: resolve(import.meta.dirname, "exhibition.html"),
      },
    },
  },
});
