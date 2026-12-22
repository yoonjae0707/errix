try {
  const theme = localStorage.getItem('errix.theme.v1')
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
} catch {
  // The system theme is available without local storage.
}
