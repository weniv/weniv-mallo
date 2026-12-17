// 파일을 붙일 때 클립보드를 잠깐 빌린다. 그 앞에 사용자가 복사해 둔 글·서식·그림을 들고 있다가 그대로 돌려놓는다.
// 탐색기에서 복사해 둔 파일은 Electron으로 되돌릴 수 없어 비운다.
// Electron 45부터 클립보드는 모두 Promise로 읽고 쓴다.
const KEEP = /^(text\/(plain|html|rtf)|image\/png)$/;

/** 지금 복사된 것을 읽어 두고, 돌려놓는 함수를 준다. Item은 Electron의 ClipboardItem */
const keepClipboard = async (clipboard, Item) => {
  const kept = [];
  for (const item of await clipboard.read().catch(() => [])) {
    const data = {};
    for (const type of item.types.filter((name) => KEEP.test(name))) {
      const value = await item.getType(type).catch(() => null);
      if (value) data[type] = value;
    }
    if (Object.keys(data).length) kept.push(new Item(data));
  }
  return async () => {
    if (kept.length) await clipboard.write(kept);
    else clipboard.clear();
  };
};

module.exports = { keepClipboard };
