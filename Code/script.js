// script.js  モジュールとして読み込むこと（<script type="module" src="script.js">）

// ============ Firebase（モジュラー） ============
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js";
import {
  getDatabase, ref, push, set, get, child, remove, onValue, off
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-database.js";

// 既存 index.html の設定と同一（Analyticsは未使用）:contentReference[oaicite:0]{index=0}
const firebaseConfig = {
  apiKey: "AIzaSyB3aqN9bb12xHE4cK9enu4NakEBlBaCCJM",
  authDomain: "sharebelongings.firebaseapp.com",
  databaseURL: "https://sharebelongings-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "sharebelongings",
  storageBucket: "sharebelongings.firebasestorage.app",
  messagingSenderId: "740763583039",
  appId: "1:740763583039:web:e1cd0353b92cd616a66e8a",
  measurementId: "G-QG4FHWWEYX"
};
const app = initializeApp(firebaseConfig);
const rtdb = getDatabase(app);

// ============ IndexedDB → *SQL 命名（もとの個人DBを置換） ============
// 元ファイルの IndexedDB 名称を踏襲:contentReference[oaicite:1]{index=1}
const DB_NAME = "individualDB";
const STORE_NAME = "individualStore";

function openLocalSQL() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onerror = () => reject("DB open error");
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
      }
    };
    req.onsuccess = (e) => resolve(e.target.result);
  });
}

// CREATE
async function insertBelongingSQL(name) {
  const db = await openLocalSQL();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).add({ name });
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej("insert error");
  });
}

// READ
async function selectAllBelongingsSQL() {
  const db = await openLocalSQL();
  const tx = db.transaction(STORE_NAME, "readonly");
  const store = tx.objectStore(STORE_NAME);
  const req = store.getAll();
  return new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej("getAll error");
  });
}

// DELETE
async function deleteBelongingSQL(id) {
  const db = await openLocalSQL();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).delete(id);
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej("delete error");
  });
}

// ============ Realtime Database（共有） ============
const RT_PATH = "belongings/shared";

async function insertBelongingRTDB(name) {
  const listRef = ref(rtdb, RT_PATH);
  const newRef = push(listRef);
  await set(newRef, { name });
  return newRef.key;
}

async function selectAllBelongingsRTDB() {
  const snap = await get(child(ref(rtdb), RT_PATH));
  if (!snap.exists()) return [];
  const obj = snap.val();
  return Object.entries(obj).map(([key, v]) => ({ id: key, name: v.name }));
}

function subscribeBelongingsRTDB(callback) {
  const listRef = ref(rtdb, RT_PATH);
  const handler = (snap) => {
    if (!snap.exists()) {
      callback([]);
      return;
    }
    const obj = snap.val();
    const arr = Object.entries(obj).map(([key, v]) => ({ id: key, name: v.name }));
    callback(arr);
  };
  onValue(listRef, handler);
  return () => off(listRef, "value", handler);
}

async function deleteBelongingRTDB(id) {
  await remove(ref(rtdb, `${RT_PATH}/${id}`));
}

// ============ DOM 参照 ============
// index.html 側は以下の構造を前提
// - form#belongings_form, input#belonging_input, select#mode_select
// - div#shared_list, div#local_list（共有と個人の表示領域）
const form = document.getElementById("belongings_form");
const input = document.getElementById("belonging_input");
const modeSelect = document.getElementById("mode_select");
const sharedListDiv = document.getElementById("shared_list");
const localListDiv = document.getElementById("local_list");

// ============ 描画 ============
// targetDiv に items を描画。削除ボタンは p の右横に配置。
function renderList(targetDiv, items, mode) {
  targetDiv.innerHTML = "";
  if (!items.length) {
    targetDiv.textContent = "項目はありません。";
    return;
  }
  const frag = document.createDocumentFragment();
  items.forEach((item) => {
    const row = document.createElement("div");
    row.dataset.id = item.id ?? "";

    const nameP = document.createElement("p");
    nameP.textContent = item.name;
    row.appendChild(nameP);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.textContent = "削除";
    delBtn.addEventListener("click", async () => {
      if (mode === "local") {
        await deleteBelongingSQL(item.id);
        await refreshLocal();
      } else {
        await deleteBelongingRTDB(item.id);
        // RTDB は購読で自動反映
      }
    });
    row.appendChild(delBtn);

    frag.appendChild(row);
  });
  targetDiv.appendChild(frag);
}

// 個人側更新
async function refreshLocal() {
  const rows = await selectAllBelongingsSQL();
  renderList(localListDiv, rows.map(r => ({ id: r.id, name: r.name })), "local");
}

// 共有側購読
let unsubscribeRT = null;
function startSharedSubscription() {
  if (unsubscribeRT) unsubscribeRT();
  unsubscribeRT = subscribeBelongingsRTDB((items) => {
    renderList(sharedListDiv, items, "rtdb");
  });
}

// ============ フォーム送信 ============
// セレクトで保存先を選び、同一UIから両方に追加可能。
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = input.value.trim();
  if (!v) return;
  const mode = modeSelect.value; // "rtdb" or "local"

  if (mode === "local") {
    await insertBelongingSQL(v);
    await refreshLocal();
  } else {
    await insertBelongingRTDB(v);
    // 共有側は購読で反映
  }
  input.value = "";
  input.focus();
});

// ============ 初期化 ============
(async function init() {
  await refreshLocal();
  startSharedSubscription();
})();
