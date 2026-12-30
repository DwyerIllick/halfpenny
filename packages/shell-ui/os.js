// Words that differ between a Mac and a Windows computer.
export const WIN = /Win/.test(navigator.platform), PC = WIN ? "PC" : "Mac", SYSTEM = WIN ? "Windows" : "macOS";
if (WIN) document.documentElement.classList.add("win");
