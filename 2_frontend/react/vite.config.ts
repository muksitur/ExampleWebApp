import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
	root: "react",
	plugins: [react()],
	server: {
		host: "0.0.0.0",
		proxy: {
			"/example": "http://localhost:4800",
		},
	},
	build: {
		outDir: "../dist-react",
		emptyOutDir: true,
	},
});
