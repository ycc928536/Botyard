import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "vendor-react", test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/ },
            { name: "vendor-highlight", test: /node_modules[\\/]highlight\.js[\\/]/ },
            { name: "vendor-tauri", test: /node_modules[\\/]@tauri-apps[\\/]/ },
            { name: "settings-chunk", test: /src[\\/]components[\\/](?:RunSettingsPanel|settings[\\/])/ }
          ]
        }
      }
    }
  },
  test: {
    environment: "jsdom",
    // The longest App interaction tests come close to the 5 s default when every file runs at once.
    testTimeout: 15_000,
    setupFiles: ["./src/test-setup.ts"]
  },
  server: {
    port: 1420,
    strictPort: true
  }
});
