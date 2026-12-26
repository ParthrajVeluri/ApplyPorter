// Clicking the icon opens the panel and gives the extension access to this tab only.
// Nothing is read or filled in until the user clicks "Fill this form" in the panel.
chrome.action.onClicked.addListener((tab) => {
  // No await: Chrome opens the panel only while it is still handling the click.
  chrome.sidePanel.setOptions({ tabId: tab.id, path: `panel/panel.html?tab=${tab.id}`, enabled: true });
  chrome.sidePanel.open({ tabId: tab.id });
});

// The portal fetches a job that the user clicked "Tailor resume" for, and gives back the documents that
// the user wants in the form. It needs the random id from the address that the panel opened. Only
// the addresses under "externally_connectable" in manifest.json can send messages at all.
chrome.runtime.onMessageExternal.addListener((message, sender, reply) => {
  answerPortal(message).then(reply, () => reply(null));
  return true; // the reply comes later
});

// message: { id }, with documents { resume, letter, letterText } if they are ready to be used.
async function answerPortal({ id, documents }) {
  const key = `tailor ${id}`;
  const { [key]: job } = await chrome.storage.session.get(key);
  if (!job) return null;
  if (!documents) return { company: job.company, title: job.title, link: job.link, posting: job.posting, letter: job.letter };
  await chrome.storage.session.set({ [`documents ${job.tab}`]: { ...documents, company: job.company, title: job.title } });
  return { done: true };
}
