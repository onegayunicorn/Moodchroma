function byId(id) {
  return document.getElementById(id);
}

function openDialog(dialog) {
  if (!dialog || dialog.open) return;
  try {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  } catch (error) {
    dialog.setAttribute('open', '');
  }
}

function copyFallback(text) {
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  const copied = document.execCommand('copy');
  field.remove();
  if (!copied) throw new Error('Clipboard unavailable');
}

export function bindAndroidGuide({ notify, t }) {
  const openButton = byId('openAndroidGuideBtn');
  const dialog = byId('androidGuideDialog');
  const sample = byId('androidGradleSample');
  const copyButton = byId('copyGradleConfigBtn');
  const downloadButton = byId('downloadGradleConfigBtn');

  openButton?.addEventListener('click', () => openDialog(dialog));

  copyButton?.addEventListener('click', async () => {
    const text = sample?.textContent || '';
    if (!text.trim()) {
      notify(t('androidGuide.copyError'));
      return;
    }
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else copyFallback(text);
      notify(t('androidGuide.copySuccess'));
    } catch (error) {
      try {
        copyFallback(text);
        notify(t('androidGuide.copySuccess'));
      } catch (fallbackError) {
        notify(t('androidGuide.copyError'));
      }
    }
  });

  downloadButton?.addEventListener('click', () => {
    const text = sample?.textContent || '';
    if (!text.trim()) {
      notify(t('androidGuide.downloadError'));
      return;
    }
    try {
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'MoodChroma-app-build.gradle';
      link.hidden = true;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(t('androidGuide.downloadSuccess'));
    } catch (error) {
      notify(t('androidGuide.downloadError'));
    }
  });
}
