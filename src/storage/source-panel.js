import { getLanguage } from '../i18n/index.js';

const words = {
  zh: {
    choose: '这台 Mac 以后打开哪份清单？',
    explain: '如果已有 iCloud 清单，选它后会等原清单恢复。首次使用且看不到云端清单时，请选本机。选好后退出并重新打开 TodoBall。两份清单都保留，不合并。',
    icloud: '使用 iCloud', local: '只用这台 Mac',
    chosen: '已记住选择。请退出并重新打开 TodoBall。',
    error: '未能记住选择。请检查数据文件夹后重新打开。',
    offline: '暂时无法打开 iCloud 清单',
    offlineDetail: '新待办先保存在这台 Mac。恢复后自动补入当前 iCloud 路径下的清单。同步前无法修改旧待办，新增提醒也要等同步后才生效。',
    pending: '待同步', more: '每次最多处理 32 条。如有剩余，请再点一次同步。',
    failed: '有待办未能核对，保留在这台 Mac。请核对清单后手动同步。',
    saveFailed: '保存未确认，文字还在输入框里。请核对后再试。',
    custom: '正在使用手动指定的位置。请确认 AI 使用相同的清单。',
  },
  en: {
    choose: 'Which list should this Mac use?',
    explain: 'Choose iCloud only to wait for an existing cloud list. New here without iCloud? Choose this Mac. Quit and reopen TodoBall. Both lists stay separate.',
    icloud: 'Use iCloud', local: 'This Mac only',
    chosen: 'Choice saved. Quit and reopen TodoBall.',
    error: 'Could not save your choice. Check the data folder and reopen TodoBall.',
    offline: 'Your iCloud list is unavailable',
    offlineDetail: 'New tasks stay on this Mac until the list at the current iCloud path is available. Edits and new reminders must wait for sync.',
    pending: 'Pending sync', more: 'Up to 32 tasks per pass. Sync again if more remain.',
    failed: 'Some tasks could not be verified. They are still on this Mac. Check the list and sync manually.',
    saveFailed: 'Could not save. Your draft is still here. Check your list and try again.',
    custom: 'Using a manually selected folder. Check that your AI uses the same list.',
  },
};

/**
 * Keep offline tasks separate from the editable list and preserve their plain text.
 * @param {{root:HTMLElement,base:HTMLElement,choose:Function}} options Storage message area and source selection.
 * @returns {Function} Render current source, pending batch and any read or write errors.
 */
export function createSourcePanel({root,base,choose}) {
  const title = document.createElement('strong'), hint = document.createElement('p');
  const choices = document.createElement('div'), list = document.createElement('ul');
  const message = document.createElement('p');
  message.setAttribute('role','status');
  const buttons = ['icloud','local'].map(source => {
    const button = document.createElement('button');
    button.type = 'button';
    button.addEventListener('click', () => choose(source));
    choices.append(button);
    return button;
  });
  root.append(title, hint, choices, list, message);
  return ({source, selecting, saveFailed, pending}) => {
    const text = words[getLanguage()] || words.en;
    const offline = source === 'offline', selectingList = ['choose','chosen','error'].includes(source);
    base.classList.toggle('cloud-offline', offline);
    base.classList.toggle('source-choice', selectingList);
    const showQueue = offline || source === 'icloud' || source === 'custom';
    const items = showQueue ? pending.items : [];
    const problem = showQueue && (pending.failed || pending.more);
    root.hidden = !offline && !selectingList && !items.length && !problem && source !== 'custom' && !saveFailed;
    title.textContent = offline ? text.offline : selectingList ? text[source] : items.length ? text.pending : '';
    hint.textContent = offline ? text.offlineDetail : source === 'choose' ? text.explain : source === 'custom' ? text.custom : '';
    choices.hidden = source !== 'choose';
    buttons.forEach((button,index) => { button.textContent = index ? text.local : text.icloud; button.disabled = selecting; });
    list.replaceChildren(...items.map(item => {
      const row = document.createElement('li'), badge = document.createElement('span');
      badge.textContent = text.pending;
      row.append(badge, document.createTextNode(item.text));
      return row;
    }));
    message.textContent = saveFailed ? text.saveFailed : problem ? (pending.failed ? text.failed : text.more) : '';
  };
}
