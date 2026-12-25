// Clicking the icon opens the panel and gives the extension access to this tab only.
// Nothing is read or filled in until the user clicks "Fill this form" in the panel.
chrome.action.onClicked.addListener((tab) => {
  // No await: Chrome opens the panel only while it is still handling the click.
  chrome.sidePanel.setOptions({ tabId: tab.id, path: `panel/panel.html?tab=${tab.id}`, enabled: true });
  chrome.sidePanel.open({ tabId: tab.id });
});
