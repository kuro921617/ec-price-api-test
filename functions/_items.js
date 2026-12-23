// 商品別ページと比較ページで共有する商品一覧（slug: 検索語）
export const ITEMS = {
  "dyson-v12": "ダイソン V12",
  "wf-1000xm6": "WF-1000XM6",
  "wh-1000xm5": "WH-1000XM5",
  "airpods-pro-3": "AirPods Pro 3",
  "iphone-16-pro-256gb": "iPhone 16 Pro 256GB",
  "galaxy-z-fold7": "Galaxy Z Fold7",
  "switch-oled": "Nintendo Switch 有機ELモデル",
  "roomba-j7": "ルンバ j7",
  "mx-master-3s": "Logicool MX MASTER 3S",
  "kindle-paperwhite": "Kindle Paperwhite",
  "anker-737-power-bank": "Anker 737 Power Bank",
  "switchbot-curtain-3": "SwitchBot カーテン3",
  "benq-screenbar": "BenQ ScreenBar",
  "elgato-stream-deck-mk2": "Elgato Stream Deck MK.2",
  "shokz-openrun-pro-2": "Shokz OpenRun Pro 2",
  "dji-osmo-pocket-3": "DJI Osmo Pocket 3",
  "jbl-flip-7": "JBL FLIP 7",
  "echo-dot-5": "Echo Dot 第5世代",
  "ugreen-nexode-65w": "UGREEN Nexode 充電器 65W",
  "esr-magsafe-3in1": "ESR MagSafe対応 3in1 ワイヤレス充電スタンド",
};

// 2商品比較ページの組み合わせ（slug同士）。ITEMSに無いslugを含む組は表示しない。
export const COMPARE_PAIRS = [
  ["wf-1000xm6", "wh-1000xm5"],
  ["wf-1000xm6", "airpods-pro-3"],
  ["airpods-pro-3", "shokz-openrun-pro-2"],
  ["iphone-16-pro-256gb", "galaxy-z-fold7"],
  ["dyson-v12", "roomba-j7"],
  ["mx-master-3s", "elgato-stream-deck-mk2"],
  ["anker-737-power-bank", "ugreen-nexode-65w"],
  ["switchbot-curtain-3", "echo-dot-5"],
  ["kindle-paperwhite", "switch-oled"],
  ["benq-screenbar", "jbl-flip-7"],
];
