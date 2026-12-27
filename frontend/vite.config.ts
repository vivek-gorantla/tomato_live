import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 3000,
    strictPort: true,
    proxy: {
      "/api": {
        target:
          process.env.VITE_API_TARGET ??
          "https://respectful-forgiveness-production-f15da0db.up.railway.app",
        changeOrigin: true,
        secure: true,
      },
    },
  },
});
