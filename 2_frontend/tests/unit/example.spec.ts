import { expect } from "chai";
import router from "@/router/router";

describe("application routes", () => {
	it("resolves each application page", async () => {
		const routes = [
			{ path: "/", name: "home" },
			{ path: "/about", name: "about" },
			{ path: "/todos", name: "todos" },
			{ path: "/stories", name: "stories" },
		];

		for (const route of routes) {
			await router.push(route.path);
			expect(router.currentRoute.name).to.equal(route.name);
		}
	});

	it("redirects unknown paths to the home page", async () => {
		await router.push("/unknown");
		expect(router.currentRoute.name).to.equal("home");
	});
});
