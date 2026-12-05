// Apply the saved appearance before styles or React can paint.
(() => {
  let preference = "dark";
  try {
    const saved = localStorage.getItem("learnflow.theme");
    if (saved === "light" || saved === "system") preference = saved;
  } catch { /* use the default when storage is unavailable */ }
  const theme = preference === "system"
    ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : preference;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#10151e" : "#f4f6f2");
})();
