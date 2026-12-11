/** @typedef {typeof import("./mahjong_constants.js").MahjongWinPolicy} WinPolicies */
/** @typedef {typeof import("./mahjong_constants.js").MahjongKongPayer} KongPayers */
/** @typedef {typeof import("./mahjong_constants.js").MAHJONG_KONG_TYPES[number]} KongType */

/**
 * @typedef {object} MahjongKongPaymentConfig
 * @property {number} amount 各付款座位每笔的基础杠分，取非负有限数。
 * @property {KongPayers[keyof KongPayers]} payer 由其余玩家全付，或仅由提供该牌的玩家付分。
 * @property {boolean} dealerDouble 涉及庄家的每笔支付是否翻倍。
 */

/**
 * @typedef {object} MahjongRuleConfig
 * @property {boolean} includeHonors 是否使用东南西北中发白七种字牌。
 * @property {boolean} includeFlowers 是否使用花牌，摸到花牌要亮出并补牌。
 * @property {number} reserveTiles 正常摸牌截止线后的预留牌数，取 6 至 16 的整数。
 * @property {boolean} useWildTile 是否从预留区翻宝牌。
 * @property {boolean} allowChi 是否允许吃上家的弃牌。
 * @property {boolean} allowReady 是否允许报听并锁定胡口。
 * @property {boolean} showConcealedKong 是否公开暗杠牌面。
 * @property {boolean} allowRobKong 是否允许抢补杠胡牌。
 * @property {WinPolicies[keyof WinPolicies]} winPolicy 多家请求胡同一张牌时按座次、最高番或多人同时胡裁决。
 * @property {boolean} datongHonors 是否启用大同亮字、摸字补牌及其打牌和将牌限制。
 * @property {number} dealerRounds 庄位绕全桌几圈后比赛结束，取正整数。
 * @property {number} dealerWinMultiplier 首次坐庄的胡分倍数，至少为 1，每连庄一次加 1。
 * @property {number} nonDealerDiscardShare 非庄家点炮承担的罚分比例。
 * @property {number} dealerDiscardShare 庄家点炮承担的罚分比例。
 * @property {number} dealerOtherShare 他人点炮时庄家承担剩余罚分的比例。
 * @property {number} dealerSelfDrawShare 他人自摸时庄家承担的罚分比例。
 * @property {Record<string, number>} fan 番型 ID 对应番值；参见 JSON 的 fanNames。番值为 0 时关闭该项。
 * @property {Record<KongType, MahjongKongPaymentConfig>} kongPayments 明杠、暗杠和补杠各自的付款规则。
 */

/**
 * 玩法预设或调用方提供的局部规则。番表和杠分也按字段覆盖，其余规则沿用继承值。
 * @typedef {Partial<Omit<MahjongRuleConfig, "fan"|"kongPayments">> & {
 *   fan?: Partial<MahjongRuleConfig["fan"]>,
 *   kongPayments?: Partial<Record<KongType, Partial<MahjongKongPaymentConfig>>>,
 * }} MahjongRuleOverrides
 */

/**
 * @typedef {object} MahjongVariantDisplay
 * @property {string} icon 卡片上显示的文字或 emoji。
 * @property {string} name 可选玩法名称。
 * @property {string} description 简短的玩法说明。
 */

/**
 * @typedef {object} MahjongVariantDefinition 单个预设的规则和可选的展示文案。
 * @property {MahjongVariantDisplay} [display] 可选的纯文本展示元数据，不影响游戏规则。
 */

/**
 * @typedef {object} MahjongVariantConfig
 * @property {Record<string, MahjongVariantDefinition & MahjongRuleOverrides>} variants 按玩法 ID 保存规则和可选展示元数据。默认玩法填全，其余玩法按字段继承默认规则。
 * @property {Record<string, string>} fanNames 番型 ID 对应的中文名称，键名与默认玩法的 fan 对应。
 */

export {};
