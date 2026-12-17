// 앱 길잡이: 프로그램마다 다른 버릇을 적은 짧은 글(hints/*.md). 연결 코드가 아니라 AI가 읽는 설명이다.
// 맨 위 --- 사이에 어느 창에 쓰는지 적는다.
//   app: kakaotalk, kakaotalkui     프로그램 이름 (쉼표로 여럿)
//   title: Discord                  창 제목에 들어 있는 글 (웹으로 쓰는 서비스용). 앞에 =를 붙이면 제목이 꼭 그것일 때만
//   send: user                      보내기는 사용자가 직접 누른다 (AI는 글만 넣는다)
// 사용자가 데이터 폴더의 hints/에 더한 글도 함께 읽는다. 길잡이로 안전 검사를 느슨하게 할 수는 없다.
const fs = require("node:fs");
const path = require("node:path");
const { exeBase } = require("./safety");

const parseHint = (name, source) => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source.replace(/^﻿/, ""));
  if (!match) return null;
  const meta = Object.fromEntries(
    match[1]
      .split(/\r?\n/)
      .map((line) => /^(\w+)\s*:\s*(.*)$/.exec(line))
      .filter(Boolean)
      .map(([, key, value]) => [key, value.trim()]),
  );
  const list = (value) => String(value || "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  return { name, apps: list(meta.app), titles: list(meta.title), sendByUser: meta.send === "user", body: match[2].trim().slice(0, 3000) };
};

const loadHints = (folders) =>
  folders.flatMap((folder) => {
    let files = [];
    try {
      files = fs.readdirSync(folder).filter((file) => file.endsWith(".md"));
    } catch {
      return [];
    }
    return files
      .map((file) => {
        try {
          return parseHint(file, fs.readFileSync(path.join(folder, file), "utf8"));
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  });

/** 창에 맞는 길잡이를 모두 찾는다 */
const hintsFor = (hints, win) => {
  const exe = exeBase(win?.app);
  const title = String(win?.title || "").toLowerCase();
  return hints.filter((hint) => hint.apps.includes(exe) || hint.titles.some((text) => (text.startsWith("=") ? title === text.slice(1) : title.includes(text))));
};

module.exports = { loadHints, hintsFor, parseHint };
