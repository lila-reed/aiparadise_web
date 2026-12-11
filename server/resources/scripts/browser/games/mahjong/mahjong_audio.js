const AUDIO_PATH = "/audio/mahjong/";
const VOICES = new Set(["male", "female"]);
const SOUND_FILES = new Set([
  "buhua", "chi", "feng_bei", "feng_dong", "feng_nan", "feng_xi", "gang", "haidilaoyue", "hua",
  "hule", "jian_bai", "jian_fa", "jian_zhong", "peng", "qianggang", "tingpai", "tiao_1", "tiao_2",
  "tiao_3", "tiao_4", "tiao_5", "tiao_6", "tiao_7", "tiao_8", "tiao_9", "tong_1", "tong_2",
  "tong_3", "tong_4", "tong_5", "tong_6", "tong_7", "tong_8", "tong_9", "wan_1", "wan_2",
  "wan_3", "wan_4", "wan_5", "wan_6", "wan_7", "wan_8", "wan_9", "zimo",
]);
const WIND_SOUNDS = ["feng_dong", "feng_nan", "feng_xi", "feng_bei"];
const DRAGON_SOUNDS = ["jian_zhong", "jian_fa", "jian_bai"];

/** 返回一张被打出麻将牌对应的叫牌语音。 */
export function getMahjongDiscardSound(tile) {
  if (!Number.isInteger(tile) || tile < 0 || tile > 41) return null;
  if (tile < 9) return `wan_${tile + 1}`;
  if (tile < 18) return `tiao_${tile - 8}`;
  if (tile < 27) return `tong_${tile - 17}`;
  if (tile < 31) return WIND_SOUNDS[tile - 27];
  if (tile < 34) return DRAGON_SOUNDS[tile - 31];
  return "hua";
}

/** 返回吃碰杠、报听或补花操作的语音。 */
export function getMahjongMeldSound(type) {
  switch (type) {
    case "chi": return "chi";
    case "peng": return "peng";
    case "exposedKong":
    case "concealedKong":
    case "addedKong": return "gang";
    case "flower": return "buhua";
    default: return null;
  }
}

/** 根据胡牌来源和番型选择结算语音。 */
export function getMahjongWinSound(win, offer) {
  if (win?.robKong || offer?.type === "addedKong") return "qianggang";
  if (win?.fromSeat === null) {
    if (win.patterns?.some(pattern => pattern.id === "lastTileDraw")) return "haidilaoyue";
    return "zimo";
  }
  return "hule";
}

/** 机器人固定使用男声，其他性别资料均使用女声。 */
export function getMahjongVoice(gender, isBot) {
  return isBot || gender === "男" ? "male" : "female";
}

/** 播放麻将语音并在多个动作连续到达时按顺序排队。 */
export class MahjongAudio {
  #button;
  #onError;
  #muted = false;
  #queue = [];
  #current = null;

  /** @param {HTMLButtonElement} button 静音切换按钮。 @param {(error: Error) => void} onError 播放失败回调。 */
  constructor(button, onError = () => {}) {
    this.#button = button;
    this.#onError = onError;
    this.#button.addEventListener("click", () => this.setMuted(!this.#muted));
    this.#renderButton();
  }

  /** 静音或恢复语音；静音时清空队列并立即停止当前音频。 */
  setMuted(muted) {
    this.#muted = Boolean(muted);
    if (this.#muted) {
      this.#queue = [];
      this.#current?.pause();
      this.#current = null;
    }
    this.#renderButton();
  }

  /** 将一条合法语音加入播放队列。 */
  play(sound, voice) {
    if (this.#muted || !SOUND_FILES.has(sound) || !VOICES.has(voice)) return;
    this.#queue.push({ sound, voice });
    this.#playNext();
  }

  #renderButton() {
    const label = this.#muted ? "开启音效" : "静音";
    this.#button.textContent = this.#muted ? "🔇" : "🔊";
    this.#button.setAttribute("aria-label", label);
    this.#button.title = label;
    this.#button.setAttribute("aria-pressed", String(this.#muted));
  }

  #playNext() {
    if (this.#muted || this.#current || !this.#queue.length) return;
    const { sound, voice } = this.#queue.shift();
    const audio = new Audio(`${AUDIO_PATH}${voice}/${sound}.wav`);
    this.#current = audio;
    let completed = false;
    const finish = () => {
      if (completed) return;
      completed = true;
      if (this.#current !== audio) return;
      this.#current = null;
      this.#playNext();
    };
    const reportError = error => {
      if (this.#current !== audio) return;
      this.#onError(new Error(`麻将音效播放失败：${error.message}`));
      finish();
    };
    audio.addEventListener("ended", finish, { once: true });
    audio.addEventListener("error", () => reportError(new Error(`${voice}/${sound}.wav`)), { once: true });
    try {
      const playback = audio.play();
      if (playback && typeof playback.catch === "function") playback.catch(reportError);
    } catch (error) {
      reportError(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
