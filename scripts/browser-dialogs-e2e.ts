import { runBrowserFixture } from "./browser-fixture";

await runBrowserFixture({ name: "dialogs", title: "dialog", cases: { minimum: 47 }, quickJs: true, pagePreload: true });
