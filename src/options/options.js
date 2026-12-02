import { $ } from '../lib/dom.js';
import { getSettings, saveSettings } from '../lib/storage.js';
import { DEFAULT_SETTINGS } from '../config/detection-rules.js';

const num = (id) => Math.max(1, Number($('#' + id).value) || 1);

function fill(s) {
  $('#maxProductPages').value = s.maxProductPages;
  $('#stopEarly').checked = s.stopEarly;
  [$('#pageMin').value, $('#pageMax').value] = s.pageDelay;
  [$('#storeMin').value, $('#storeMax').value] = s.storeDelay;
  $('#widgetTimeout').value = s.widgetTimeout;
  for (const k of ['captureScreenshots', 'recordYmal']) $('#' + k).checked = s[k];
}

$('#form').onsubmit = async (e) => {
  e.preventDefault();
  const pageDelay = [num('pageMin'), num('pageMax')].sort((a, b) => a - b);
  const storeDelay = [num('storeMin'), num('storeMax')].sort((a, b) => a - b);
  await saveSettings({
    maxProductPages: num('maxProductPages'), stopEarly: $('#stopEarly').checked, pageDelay, storeDelay,
    widgetTimeout: num('widgetTimeout'), captureScreenshots: $('#captureScreenshots').checked,
    recordYmal: $('#recordYmal').checked
  });
  fill(await getSettings());
  $('#saved').hidden = false; setTimeout(() => ($('#saved').hidden = true), 2000);
};
$('#reset').onclick = async () => { await saveSettings(DEFAULT_SETTINGS); fill(DEFAULT_SETTINGS); };
getSettings().then(fill);
