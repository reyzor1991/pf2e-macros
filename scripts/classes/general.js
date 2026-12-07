import {
    defDCMap,
    moduleName,
    OFF_GUARD_TARGET_EFF,
    AID_MACRO_ICONS,
    AID_MACRO_LORE_ICON,
    AID_MACRO_DEFAULT_ICON
} from "../const.js";
import {
    actorFeat,
    addItemToActor,
    baseAttackWeaponForm,
    baseMapForm,
    combinedDamage,
    distanceIsCorrect,
    eventSkipped,
    favoriteWeapon,
    getMap,
    hasFeatBySourceId,
    increaseConditionForActor,
    isGM,
    readDialogChecked,
    readDialogSelectedDataset,
    readDialogValue,
    rollSkipDialog,
    selectIf,
    setEffectToActor,
    shareLanguage,
    veryHardDCByLvl
} from "../lib.js";
import {socketlibSocket} from "../hooks/setup.js";
import {RepairForm} from "../forms/repair.js";

async function addImmunity(_token, target) {
    const exampleImmunityEffect = {
        type: 'effect',
        name: `Scare to Death Immunity (${_token.actor.name})`,
        img: `${_token.document.texture.src}`,
        system: {
            tokenIcon: {show: true},
            duration: {value: '1', unit: 'minutes', sustained: false, expiry: 'turn-start'},
            rules: [],
            slug: `scare-to-death-immunity-${_token.actor.id}`
        },
    };
    await addItemToActor(target, exampleImmunityEffect);
}

export async function gmCounteract_step1(actorUuid, isFixed, fixedValue, userId) {
    let actor = await fromUuid(actorUuid)

    let options = isFixed ? '' : actor.itemTypes.spellcastingEntry.map((w, i) => `<option value=${i}>${w.name}</option>`).join('')

    let spellcast = isFixed ? '' : `
        <p class="">
            <strong>Spellcasting</strong>
            <select id="fob1" autofocus>
                ${options}
            </select>
        </p>
    `

    const {dc, cl, tl, idx} = await foundry.applications.api.DialogV2.wait({
        window: {title: "Counteract"},
        content: `
        <p class="">
            <strong>DC</strong>
            <input class='dc' type="number" value='10' min=0 style="width: 5ch;">
        </p>
        <p class="">
            <strong>Counteraction level</strong>
            <input class='cl' type="number" value=1 min=0 max=10 style="width: 5ch;">
        </p>
        <p class="">
            <strong>Target level</strong>
            <input class='tl' type="number" value=1 min=0 max=10 style="width: 5ch;">
        </p>
        ${spellcast}
    `,
        buttons: [{
            action: "ok",
            label: "Counteract",
            icon: "<i class='fa-solid fa-hand'></i>",
            callback: (event, button, form) => {
                return {
                    dc: Number(readDialogValue(form, ".dc")) ?? 0,
                    cl: Number(readDialogValue(form, ".cl")) ?? 0,
                    tl: Number(readDialogValue(form, ".tl")) ?? 0,
                    idx: Number(readDialogValue(form, "#fob1")),
                }
            }
        }, {
            action: "cancel",
            label: "Cancel",
            icon: "<i class='fa-solid fa-ban'></i>",
        }],
        default: "ok",
        position: {width: 300}
    });

    if (!dc) {
        return
    }

    if (isGM()) {
        await gmCounteract_step2(actorUuid, dc, cl, tl, idx, fixedValue)
    } else {
        socketlibSocket.executeForUsers("gmCounteract_step2", [userId], actorUuid, dc, cl, tl, idx, fixedValue);
    }
}

export async function gmCounteract_step2(actorUuid, dc, cl, tl, idx, fixedValue) {
    let actor = await fromUuid(actorUuid)
    await counteractRoll(actor, dc, cl, tl, idx, fixedValue)
}

async function counteractFailMessage() {
    await ChatMessage.create({
        style: CONST.CHAT_MESSAGE_STYLES.OOC,
        content: `Counteract failed`
    });
}

async function counteractSuccessMessage() {
    await ChatMessage.create({
        style: CONST.CHAT_MESSAGE_STYLES.OOC,
        content: `Counteract succeed`
    });
}

async function counteractRoll(actor, dc, cl, tl, idx, fixedValue = undefined) {
    if (tl - cl >= 4) {
        await counteractFailMessage()
    } else {
        let modifiers = [];
        if (fixedValue) {
            modifiers.push(new game.pf2e.Modifier({
                label: "Fixed value",
                modifier: fixedValue,
                type: "circumstance"
            }))
        } else {
            modifiers = actor.itemTypes.spellcastingEntry[idx].statistic.check.modifiers
        }
        let res = await game.pf2e.Check.roll(
            new game.pf2e.CheckModifier('Counteract Check', {
                modifiers
            }),
            {
                actor,
                type: "counteract-check",
                dc: {value: dc},
                domains: ["all", "counteract"],
                options: new Set([
                    ...actor.getRollOptions(),
                    "counteract"
                ])
            }
        );


        let degreeOfSuccess = res.degreeOfSuccess
        if ((tl - cl) === 3 || (tl - cl) === 2) {
            if (degreeOfSuccess === 3) {
                await counteractSuccessMessage()
            } else {
                await counteractFailMessage()
            }
        } else if ((tl - cl) === 1 || (tl - cl) === 0) {
            if (degreeOfSuccess === 3 || degreeOfSuccess === 2) {
                await counteractSuccessMessage()
            } else {
                await counteractFailMessage()
            }
        } else {
            if (degreeOfSuccess === 0) {
                await counteractFailMessage()
            } else {
                await counteractSuccessMessage()
            }
        }
    }
}

export async function scareToDeath(actor) {
    if (!actor) {
        ui.notifications.info("Please select 1 token");
        return;
    }
    const feat = actorFeat(actor, "scare-to-death");
    if (!feat) {
        ui.notifications.warn(`${actor.name} does not have Scare to Death!`);
        return;
    }
    if (game.user.targets.size !== 1) {
        ui.notifications.info(`Need to select 1 token as target`);
        return;
    }
    if (!distanceIsCorrect(_token, game.user.targets.first(), 30)) {
        ui.notifications.info(`Target should be in 30ft radius`);
        return;
    }
    if (game.user.targets.first().actor?.itemTypes?.effect?.find(c => `scare-to-death-immunity-${actor.id}` === c.slug)) {
        ui.notifications.info(`Target has immunity to Scare to Death from ${actor.name}`);
        return
    }

    const extraRollOptions = ["action:scare-to-death", "emotion", "fear", "incapacitation", "general", "skill"];
    const traits = ["emotion", "fear", "incapacitation", "general", "skill"];
    const title = "Scare to Death";
    const targetDC = game.user.targets.first().actor?.getStatistic('will')?.dc;
    const dc = {
        scope: "check",
        statistic: targetDC,
        value: targetDC?.value ?? 0
    };
    const modifiers = []
    if (!shareLanguage(actor, game.user.targets.first().actor)) {
        modifiers.push(new game.pf2e.Modifier({
            label: "PF2E.Actions.Demoralize.Unintelligible",
            modifier: -4,
            type: "circumstance"
        }));
    }

    const result = await actor.skills['intimidation'].roll({
        skipDialog: rollSkipDialog(event),
        modifiers,
        origin: null,
        dc,
        traits,
        title,
        item: feat,
        target: game.user.targets.first().actor,
        extraRollOptions
    });

    await addImmunity(_token, game.user.targets.first().actor);

    if (result.degreeOfSuccess === 1) {
        await increaseConditionForActor(game.user.targets.first().actor, "frightened", 1);
    } else if (result.degreeOfSuccess === 2) {
        await increaseConditionForActor(game.user.targets.first().actor, "frightened", 2);
    } else if (result.degreeOfSuccess === 3) {
        const actorDC = actor?.getStatistic('intimidation')?.dc
        const cfResult = await game.user.targets.first().actor.saves.fortitude.roll({
            skipDialog: rollSkipDialog(event),
            origin: actor,
            dc: {
                label: "Scare to Death DC",
                value: actorDC?.value ?? 0
            }, traits: [...traits, 'death'], title, item: feat, extraRollOptions: [...extraRollOptions, 'death']
        });
        if (cfResult.degreeOfSuccess === 0) {
            ChatMessage.create({
                style: CONST.CHAT_MESSAGE_STYLES.OOC,
                content: `${game.user.targets.first().actor.name} died because of Scare to Death`
            });
        } else {
            await increaseConditionForActor(game.user.targets.first().actor, "frightened", 2);
            await increaseConditionForActor(game.user.targets.first().actor, "fleeing", 1);
        }
    }
}

export async function aid(actor, skillId) {
    let prefix = game.system.id === "pf2e"
        ? `${moduleName}.effects`
        : `${moduleName}.effects-sf2e`;
    await aidBase(actor,
        `Compendium.${prefix}.Item.w9uaEadTRdzQDvvb`,
        `Compendium.${prefix}.Item.L1hIpxQ7GSKecbg8`,
        `Compendium.${prefix}.Item.FNg7DnPqAJUHa7M3`,//+2
        `Compendium.${prefix}.Item.I2ybp2bragN3affJ`,//+3
        `Compendium.${prefix}.Item.YflHqtJFA40JQULG`,//+4
        skillId,
    )
}

export async function aidBase(actor, criticalFailure, success, criticalSuccess, criticalSuccessMaster, criticalSuccessLegendary, skillId) {
    if (!actor) {
        ui.notifications.info(`Select your token before using this macro`);
        return;
    }
    if (game.user.targets.size === 0) {
        ui.notifications.info(`Need to select target to apply Aid effect`);
        return;
    }
    let target = game.user.targets.first().actor;

    let skill = skillId ? actor.getStatistic(skillId) : null;
    if (skillId && !skill) {
        let skillName = skillId.replaceAll("-", " ").titleCase();
        ui.notifications.warn(`${actor.name} does not have ${skillName}`);
        return;
    }

    let defDC = defDCMap[game.settings.get(moduleName, "defAidDC")];
    let styles = `style="display: flex; align-items: center; justify-content: space-between;"`
    let weapons = skill ? [] : actor.system.actions.filter(h => h.ready);
    let spellCast = skill ? [] : actor.spellcasting.contents.filter(a => a.id !== "rituals");

    let skillsHtml = skill ? "" : `<option value="perception" data-skill='true'>${game.i18n.localize("PF2E.PerceptionLabel")}</option>` + Object.values(actor.skills).map(s => {
        return `<option value="${s.slug}" data-skill='true'>${s.label}</option>`
    });
    let weaponsHtml = weapons.map(s => {
        return `<option value="${s.slug}" data-skill='false'>${s.label}</option>`
    })
    let spellcastHtml = spellCast.map(s => {
        return `<option value="${s.id}" data-skill='false' data-spellcast='true'>${s.name}</option>`
    });

    let actionHtml = skill ? "" : `
        <p ${styles}>
            <strong>Skill or Attack</strong>
            <select id="actions">
                ${game.settings.get(moduleName, "aidWeaponTop") ? weaponsHtml + skillsHtml + spellcastHtml : skillsHtml + weaponsHtml + spellcastHtml}
            </select>
        </p>
    `

    const {id, isSkill, isSpellCast, dc} = await foundry.applications.api.DialogV2.wait({
        window: {title: skill ? `Aid (${skill.label})` : "Aid"},
        content: `
            ${actionHtml}
            <p ${styles}>
                <strong>DC</strong>
                <input class='dc' type="number" value='${defDC}' min="0" style="width: 5ch;">
            </p>
        `,
        buttons: [{
            action: "ok", label: "Use", icon: "<i class='fa-solid fa-hand-fist'></i>",
            callback: (event, button, form) => {
                const dcValue = parseInt(readDialogValue(form, ".dc"));
                return {
                    id: skill ? skillId : readDialogValue(form, "#actions"),
                    isSkill: skill ? true : readDialogSelectedDataset(form, "#actions", "skill") === "true",
                    isSpellCast: skill ? false : readDialogSelectedDataset(form, "#actions", "spellcast") === "true",
                    dc: Number.isFinite(dcValue) ? dcValue : defDC
                }

            }
        }, {
            action: "cancel",
            label: "Cancel",
            icon: "<i class='fa-solid fa-ban'></i>",
        }],
        default: "ok"
    }, {}, {width: 600});

    if (!id) {
        return
    }

    let roll;
    let rank;
    if (isSkill) {
        rank = id === 'perception' ? actor.perception.rank : actor.skills[id].rank;
        roll = await actor.getStatistic(id).roll({
            skipDialog: rollSkipDialog(event),
            dc,
            extraRollOptions: [`action:aid:${id}`, 'action:aid']
        })

        if (
            id === 'diplomacy'
            && hasFeatBySourceId(actor, `Compendium.${game.system.id}.classfeatures.Item.4lGhbEjlEoGP4scl`)
            && hasFeatBySourceId(actor, `Compendium.${game.system.id}.feats-srd.Item.bCizH4ByTwbLcYA1`)
        ) {//Wit&One For All
            if (roll.total >= veryHardDCByLvl(actor.level)) {
                await setEffectToActor(actor, `Compendium.${game.system.id}.feat-effects.Item.uBJsxCzNhje8m8jj`)//set panache
            }
        }
    } else if (isSpellCast) {
        let _sc = spellCast.find(w => w.id === id)?.statistic;
        if (!_sc) {
            ui.notifications.warn('Cant find corrent statistic for roll')
            return
        }

        roll = await _sc?.roll({event: eventSkipped(event), dc, options: [`action:aid:${id}`, 'action:aid']})
        rank = _sc?.rank;

    } else {
        let weapon = weapons.find(w => w.slug === id)
        roll = await weapon?.roll({
            event: eventSkipped(event),
            dc: {
                scope: "attack",
                value: dc
            }, options: [`action:aid:${id}`, 'action:aid']
        })
        rank = weapon?.options?.includes("proficiency:trained")
            ? 1
            : weapon?.options?.includes("proficiency:expert") ? 2
                : weapon?.options?.includes("proficiency:master") ? 3
                    : weapon?.options?.includes("proficiency:legendary") ? 4
                        : 0

    }

    let hasHelpFeat = hasFeatBySourceId(actor, `Compendium.${game.system.id}.feats-srd.Item.gWyCNTWUhxneOBne`);//Helpful Halfling
    let effectId = undefined;
    if (roll?.options?.degreeOfSuccess === 0 && !hasHelpFeat) {
        effectId = criticalFailure;
    } else if (roll?.options?.degreeOfSuccess === 2) {
        effectId = success;
    } else if (roll?.options?.degreeOfSuccess === 3) {
        effectId = criticalSuccess//+2
        if (rank === 4 || (rank === 3 && hasHelpFeat)) {
            effectId = criticalSuccessLegendary//+4
        } else if (rank === 3 || (rank === 2 && hasHelpFeat)) {
            effectId = criticalSuccessMaster//+3
        }
    }

    if (effectId) {
        if (actor.items.find(a => a.sourceId === `Compendium.${game.system.id}.equipment-srd.Item.XyoYrGEAhJ3iCahe`)?.isInvested) {//The Publican
            let effObj = (await fromUuid(effectId)).toObject()
            effObj.system.rules[0].value += 1;

            await addItemToActor(target, effObj);
        } else {
            await setEffectToActor(target, effectId);
        }

    }
}

export async function createAidMacro(actor) {
    const choices = [
        { slug: "perception", label: game.i18n.localize("PF2E.PerceptionLabel") },
        ...Object.entries(CONFIG.PF2E.skills).map(([slug, data]) => ({ slug, label: game.i18n.localize(data.label) }))
    ].sort((a, b) => a.label.localeCompare(b.label));
    const lores = Object.values(actor?.skills ?? {})
        .filter((skill) => skill.lore)
        .map((skill) => ({ slug: skill.slug, label: skill.label }));

    const { escapeHTML } = foundry.utils;
    const option = ({ slug, label }) => `<option value="${slug}" data-label="${escapeHTML(label)}">${escapeHTML(label)}</option>`;
    const rowStyle = `style="display: flex; align-items: center; justify-content: space-between; gap: 1em;"`;
    const loresHtml = lores.length ? `<optgroup label="Lores">${lores.map(option).join("")}</optgroup>` : "";
    const picked = await foundry.applications.api.DialogV2.wait({
        window: { title: "Create Aid Macro" },
        content: `
            <p ${rowStyle}>
                <strong>Skill</strong>
                <select name="skill">
                    <optgroup label="Skills">${choices.map(option).join("")}</optgroup>
                    ${loresHtml}
                </select>
            </p>
        `,
        buttons: [{
            action: "ok",
            label: "Create Macro", icon: "<i class='fa-solid fa-wand-magic-sparkles'></i>",
            default: true,
            callback: (event, button, form) => {
                const slug = readDialogValue(form, "select[name=skill]");
                const label = readDialogSelectedDataset(form, "select[name=skill]", "label");
                return { slug, label };
            },
        }, {
            action: "cancel",
            label: "Cancel", icon: "<i class='fa-solid fa-ban'></i>",
        }],
        rejectClose: false,
    });
    if (!picked?.slug) return;

    const name = `Aid (${picked.label})`;
    const command = `game.activemacros.aid(actor, ${JSON.stringify(picked.slug)});`;
    const img = AID_MACRO_ICONS[picked.slug] ?? (lores.some((lore) => lore.slug === picked.slug)
        ? AID_MACRO_LORE_ICON
        : AID_MACRO_DEFAULT_ICON
    );

    const existingMacro = game.macros.find((macro) => macro.name === name && macro.author?.id === game.user.id);
    if (existingMacro) {
        await existingMacro.update({ type: "script", command, img });
        ui.notifications.info(`Updated macro "${name}"`);
        return;
    }

    await Macro.create({
        name,
        type: "script",
        scope: "global",
        command,
        img
    });
    ui.notifications.info(`Created macro "${name}" in the Macro Directory`);
}

export async function shapeshifting(token) {
    if (!token) {
        ui.notifications.info(`Select your token before using this macro`);
    }

    console.log(token)

    let {imageLink} = await foundry.applications.api.DialogV2.wait({
        window: {title: "Link to image"},
        content: `
        <p class="">
            <strong>Image link</strong>
            <input class='dc' type="text">
        </p>
    `,
        buttons: [{
            action: "ok",
            label: "Apply",
            icon: "<i class='fa-solid fa-hand'></i>",
            callback: (event, button, form) => {
                return {
                    imageLink: readDialogValue(form, ".dc"),
                }
            }
        }, {
            action: "cancel",
            label: "Cancel",
            icon: "<i class='fa-solid fa-ban'></i>",
        }],
        default: "ok",
        position: {width: 300}
    });
    if (!imageLink) {
        return;
    }

    let rule = {
        "key": "TokenImage",
        "value": imageLink
    };

    if (token?.document?.ring?.enabled) {
        rule["ring"] = {
            "subject": {
                "texture": imageLink,
                "scale": 0.8
            },
            "colors": {}
        }
    }

    const effect = {
        type: 'effect',
        name: `Shapeshifting`,
        img: `icons/svg/circle.svg`,
        system: {
            tokenIcon: {show: true},
            duration: {value: -1, unit: 'unlimited', sustained: false, expiry: null},
            rules: [rule],
            slug: `shapeshifting-${_token.actor.id}`
        },
    };
    await addItemToActor(token.actor, effect);
}

export async function explorationActivity(actor) {
    if (!actor) {
        ui.notifications.info(`Select your token before using this macro`);
        return
    }

    let prefix = game.system.id === "pf2e"
        ? "pf2e.actionspf2e"
        : "sf2e.actions";

    const actions = [
        {
            label: 'Avoid Notice',
            img: 'icons/magic/perception/silhouette-stealth-shadow.webp',
            id: `Compendium.${prefix}.Item.IE2nThCmoyhQA0Jn`
        },
        {
            label: 'Cover Tracks',
            img: 'icons/tools/smithing/horseshoe-steel-blue.webp',
            id: `Compendium.${prefix}.Item.SB7cMECVtE06kByk`
        },
        {
            label: 'Defend',
            img: 'icons/equipment/shield/heater-steel-boss-red.webp',
            id: `Compendium.${prefix}.Item.cYtYKa1gDEl7y2N0`
        },
        {
            label: 'Detect Magic',
            img: 'icons/magic/water/vortex-water-whirlpool.webp',
            id: `Compendium.${prefix}.Item.Yb0C1uLzeHrVLl7a`
        },
        {
            label: 'Follow the Expert',
            img: 'icons/skills/social/diplomacy-unity-alliance.webp',
            id: `Compendium.${prefix}.Item.tfa4Sh7wcxCEqL29`
        },
        {
            label: 'Hustle',
            img: 'icons/skills/movement/feet-winged-boots-brown.webp',
            id: `Compendium.${prefix}.Item.JuqmIAnkL9hVGai8`
        },
        {
            label: 'Investigate',
            img: 'icons/tools/scribal/magnifying-glass.webp',
            id: `Compendium.${prefix}.Item.EwgTZBWsc8qKaViP`
        },
        {
            label: 'Refocus',
            img: 'icons/magic/perception/third-eye-blue-red.webp',
            id: `Compendium.${prefix}.Item.OSefkMgojBLqmRDh`
        },
        {
            label: 'Repeat a Spell',
            img: 'icons/magic/symbols/circle-ouroboros.webp',
            id: `Compendium.${prefix}.Item.OQaFzDtVEOMWizJJ`
        },
        {
            label: 'Scout',
            img: 'icons/tools/navigation/map-marked-red.webp',
            id: `Compendium.${prefix}.Item.kV3XM0YJeS2KCSOb`
        },
        {
            label: 'Search',
            img: 'icons/magic/perception/eye-ringed-green.webp',
            id: `Compendium.${prefix}.Item.TiNDYUGlMmxzxBYU`
        },
        {
            label: 'Track',
            img: 'icons/creatures/abilities/paw-print-yellow.webp',
            id: `Compendium.${prefix}.Item.EA5vuSgJfiHH7plD`
        }
    ];

    let activeExplorationActivities = actor.system.exploration.map(a => actor.items.get(a).sourceId)
    let buttons = actions.map((action, idx) => {
        let active = activeExplorationActivities.includes(action.id) ? 'active' : '';
        return `<span class="item ${active}" data-id="${action.id}"><img src="${action.img}" height="24">${action.label}</span>`
    }).join("");

    let content = `<div class="pf2e-exploration-activity-list">${buttons}</div>`
    let d = new foundry.applications.api.DialogV2({
        window: {title: `Exploration Activities (${actor.name})`, resizable: true},
        default: "close",
        content,
        buttons: [
            {
                action: "close",
                label: "Close",
                icon: "<i class='fa-solid fa-times'></i>",
            }
        ],
        position: {
            width: 480
        }
    });
    d.addEventListener('render', (e) => {
        const action = async (event) => {
            let button = event.currentTarget;
            let sourceId = button.dataset.id;
            let exploration = actor.system.exploration ?? [];
            if (!actor.itemTypes.action.find(a => a.sourceId === sourceId)) {//need to add
                await actor.createEmbeddedDocuments("Item", [(await fromUuid(sourceId)).toObject()])
            }
            let curId = actor.itemTypes.action.find(a => a.sourceId === sourceId)?.id;
            if (button.classList.contains('active')) {
                exploration = exploration.filter(i => i !== curId);
                button.classList.remove('active')
            } else {
                exploration.push(curId)
                button.classList.add('active')
            }
            await actor.update({"system.exploration": exploration});
            ui.notifications.info("Exploration activities were changed");
        };

        e.target.element.querySelectorAll(".pf2e-exploration-activity-list span").forEach((button) => {
            button.addEventListener("click", action);
        });
    });
    d.render(true);
}

export async function doffPartyArmor() {
    await Promise.all(
        game.actors.party.members.map(a => a.itemTypes.armor.find(i => i.isEquipped))
            .filter(b => b)
            .map(async (i) => {
                await i.actor.changeCarryType(i, {carryType: 'worn'});
            })
    );

    ChatMessage.create({content: 'Party Armor was doff'});
}

export async function targetIsOffGuard(actor) {
    if (!actor) {
        ui.notifications.info(`Select your token before using this macro`);
        return;
    }
    if (game.user.targets.size === 0) {
        ui.notifications.info(`Need to select target before using this macro`);
        return;
    }
    let target = game.user.targets.first().actor;

    let o = foundry.utils.deepClone(OFF_GUARD_TARGET_EFF());
    o.name = target.name + o.name
    o.system.rules[0].predicate.push("target:signature:" + target.signature)

    return await actor.createEmbeddedDocuments("Item", [o]);
}

export async function onOffNPCVision() {
    let value = await foundry.applications.api.DialogV2.confirm({
        window: {title: "Scene Vision"},
        content: "Do you want to enabled/disabled?<p>Yes -> Enable vision</p><p>No -> Disable vision</p>",
    });
    if (value === undefined || value === null) {
        return
    }

    game.scenes.viewed.tokens.filter(t => t?.actor?.isOfType('npc')).forEach(t => t.update({'sight.enabled': value}))
}

export async function counteract(actor) {
    if (!actor) {
        ui.notifications.info('Select token before using this macro.');
        return;
    }

    if (!actor.itemTypes.spellcastingEntry.length) {
        ui.notifications.info('Actor not have spellcasting for counteracting.');
        return
    }

    let options = actor.itemTypes.spellcastingEntry.map((w, i) => `<option value=${i}>${w.name}</option>`).join('')

    const {dc, cl, tl, idx} = await foundry.applications.api.DialogV2.wait({
        window: {title: "Counteract"},
        content: `
            <p class="">
                <strong>DC</strong>
                <input class='dc' type="number" value='10' min=0 style="width: 5ch;">
            </p>
            <p class="">
                <strong>Counteraction level</strong>
                <input class='cl' type="number" value=1 min=0 max=10 style="width: 5ch;">
            </p>
            <p class="">
                <strong>Target level</strong>
                <input class='tl' type="number" value=1 min=0 max=10 style="width: 5ch;">
            </p>
            <p class="">
                <strong>Spellcasting</strong>
                <select id="fob1" autofocus>
                    ${options}
                </select>
            </p>
        `,
        buttons: [{
            action: "ok",
            label: "Counteract",
            icon: "<i class='fa-solid fa-hand'></i>",
            callback: (event, button, form) => {
                return {
                    dc: Number(readDialogValue(form, ".dc")) ?? 0,
                    cl: Number(readDialogValue(form, ".cl")) ?? 0,
                    tl: Number(readDialogValue(form, ".tl")) ?? 0,
                    idx: Number(readDialogValue(form, "#fob1")),
                }
            }
        }, {
            action: "cancel",
            label: "Cancel",
            icon: "<i class='fa-solid fa-ban'></i>",
        }],
        default: "ok",
        position: {width: 300}
    });
    if (!dc || !tl || !cl) {
        return
    }

    await counteractRoll(actor, dc, cl, tl, idx);
}

export async function gmCounteract(actor) {
    if (!actor) {
        ui.notifications.info('Select token before using this macro.');
        return;
    }

    const {isFixed, fixedValue} = await foundry.applications.api.DialogV2.wait({
        window: {title: "Counteract "},
        content: `
            <strong>Fixed value for roll (usually for items)</strong>
            <div style="display: flex">
            <p class="">
                <strong>Is value fixed?</strong>
                <input class='isFixed' type="checkbox"">
            </p>
            <p class="">
                <strong>Fixed value</strong>
                <input class='fixedValue' type="number" value='0' min=0 style="width: 5ch;">
            </p></div>
        `,
        buttons: [{
            action: "ok",
            label: "Counteract",
            icon: "<i class='fa-solid fa-hand'></i>",
            callback: (event, button, form) => {
                const isFixed = readDialogChecked(form, ".isFixed");
                return {
                    isFixed,
                    fixedValue: !isFixed ? undefined : Number(readDialogValue(form, ".fixedValue")) ?? 0,
                }
            }
        }, {
            action: "cancel",
            label: "Cancel",
            icon: "<i class='fa-solid fa-ban'></i>",
        }],
        default: "ok",
        position: {width: 300}
    });
    if (isFixed === undefined) {
        return
    }

    if (!isFixed && !actor.itemTypes.spellcastingEntry.length) {
        ui.notifications.info('Actor not have spellcasting for counteracting.');
        return
    }

    if (isGM()) {
        await gmCounteract_step1(actor.uuid, isFixed, fixedValue, game.user.id)
    } else {
        socketlibSocket._sendRequest("gmCounteract_step1", [actor.uuid, isFixed, fixedValue, game.user.id], 0);
    }
}

export async function effectConditionInfo(_actor) {
    if (game.user.targets.size !== 1) {
        ui.notifications.info(`Need to select target to run macro`);
        return;
    }
    let target = game.user.targets.first().actor;

    let content = '';
    let effects = target.itemTypes.effect.filter(a => !a.system.unidentified).map(e => e.name)
    if (effects.length > 0) {
        content += `Target is under effects:<br>${effects.join('<br>')}`
    }
    let conds = game.user.targets.first().actor.itemTypes.condition.filter(a => !a.flags[game.system.id]?.grantedBy?.id).map(e => e.name)
    if (conds.length > 0) {
        if (content) {
            content += '<br><br>'
        }
        content += `Target is under conditions:<br>${conds.join('<br>')}`
    }
    if (!content) {
        content = 'Target is not under any effect/condition'
    }
    ChatMessage.create({
        content,
        whisper: [game.userId]
    })
}

export async function repairParty(actor) {
    if (!actor) {
        ui.notifications.info(`Select your token before using this macro`);
        return;
    }
    let party = actor.parties.first()
    if (!party) {
        ui.notifications.info(`${actor.name} is not a member of party`);
        return
    }

    let items = party.members
        .map(a => [...a.itemTypes.weapon, ...a.itemTypes.armor, ...a.itemTypes.shield])
        .flat();

    items.push(
        ...party.itemTypes.weapon,
        ...party.itemTypes.armor,
        ...party.itemTypes.shield
    );

    items = items.filter(i => i.system.hp.value !== i.system.hp.max)

    if (items.length === 0) {
        ui.notifications.info(`Party has no items for repair`);
        return
    }

    new RepairForm(actor, items)
        .render(true)
}

export async function showHeroPoints() {
    if (!game.user.isGM) {
        ui.notifications.info(`User is not GM`);
        return
    }

    let actorData = game.actors.party.members
        .filter(c => c?.isOfType('character'))
        .map(c => `${c.name} - ${c.heroPoints.value}`)
        .join('<br/>')

    let content = `Current hero points:<br/>${actorData}`

    let mData = {
        content,
        whisper: [game.userId],
        style: CONST.CHAT_MESSAGE_STYLES.OOC
    }

    ChatMessage.create(mData);
}

export async function flowingSpiritStrike(actor) {
    let feat = actor.itemTypes.feat.find(f => f.sourceId === `Compendium.${game.system.id}.classfeatures.Item.o8Q7wWx2oKvKMi1s`);
    if (!feat) {
        ui.notifications.warn(`${actor.name} does not have Flowing Spirit Strike feat!`);
        return;
    }
    let ikon = feat.flags[game.system.id].rulesSelections.grantedIkon || feat.flags[game.system.id].rulesSelections.existingIkon;
    if (!ikon) {
        ui.notifications.warn(`${actor.name} does not selected ikon!`);
        return
    }
    if (game.user.targets.size !== 1) {
        ui.notifications.info(`Need to select target to run macro`);
        return;
    }

    let weaponAction = actor.system.actions
        .find(a => a?.item?.id === ikon || a?.item?.sourceId === ikon || a?.item?.uuid === ikon);

    const {map} = await baseMapForm("Flowing Spirit Strike");

    if (map === undefined) {
        return;
    }

    await combinedDamage(
        "Flowing Spirit Strike",
        weaponAction,
        weaponAction,
        ["flowingSpiritStrike"],
        map,
        map);
}

export async function twinFlowingSpiritStrike(actor) {
    let feat = actor.itemTypes.feat.find(f => f.sourceId === `Compendium.${game.system.id}.classfeatures.Item.o8Q7wWx2oKvKMi1s`);
    if (!feat) {
        ui.notifications.warn(`${actor.name} does not have Flowing Spirit Strike feat!`);
        return;
    }
    if (game.user.targets.size !== 1) {
        ui.notifications.info(`Need to select target to run macro`);
        return;
    }

    let weapons = actor.system.actions
        .filter(h => h.ready && h.item?.isMelee && !h.item?.system?.traits?.value?.includes("unarmed"));

    let f1 = favoriteWeapon("flowing-spirit-1")
    let f2 = favoriteWeapon("flowing-spirit-2")

    let weaponOptions = '';
    let weaponOptions2 = '';
    for (const [i, value] of weapons.entries()) {
        weaponOptions += `<option value=${i} ${selectIf(f1, value.item)}>${value.item.name}</option>`
        weaponOptions2 += `<option value=${i} ${selectIf(f2, value.item)}>${value.item.name}</option>`
    }

    const {weapon1, weapon2, map} = await foundry.applications.api.DialogV2.wait({
        window: {title: "Flowing Spirit Strike"},
        content: `
            <div style="display: flex; justify-content: space-between;">
                <div>
                    <h3>First Attack</h3>
                    <select id="fob1" autofocus>
                        ${weaponOptions}
                    </select>
                </div>
                <div>
                    <h3>Second Attack</h3>
                    <select id="fob2">
                        ${weaponOptions2}
                    </select>
                </div>
            </div>
            ${getMap()}
        `,
        buttons: [{
            action: "ok", label: "Attack", icon: "<i class='fa-solid fa-hand-fist'></i>",
            callback: (event, button, form) => {
                return {
                    weapon1: readDialogValue(form, "#fob1"),
                    weapon2: readDialogValue(form, "#fob2"),
                    map: parseInt(readDialogValue(form, "#map")),
                }
            }
        }, {
            action: "cancel",
            label: "Cancel",
            icon: "<i class='fa-solid fa-ban'></i>",
        }],
        default: "ok"
    });

    if (map === undefined) {
        return;
    }

    let options = weapons[weapon1] === weapons[weapon2]
        ? ["flowingSpiritStrike"]
        : weapons[weapon1].item.system.traits.value.some((t) => t === "twin") && weapons[weapon2].item.system.traits.value.some((t) => t === "twin")
            ? ['need-twin-2nd-attack', "flowingSpiritStrike"]
            : ["flowingSpiritStrike"]

    await combinedDamage(
        "Flowing Spirit Strike",
        weapons[weapon1],
        weapons[weapon2],
        options,
        map,
        map);
}

export async function retch(actor) {
    if (!actor) {
        ui.notifications.info(`Select your token before using this macro`);
        return;
    }

    let sick = actor.itemTypes.condition.find(c => c.slug === 'sickened'
            && (c?.flags?.['patreon-v3']?.dc
            || c?.flags?.['pf2e-automations']?.dc
            || c?.flags?.['core']?.dc))
    if (!sick) {
        ui.notifications.info(`${actor.name} doesn't have sickened condition with DC value`)
        return
    }
    let dc = sick.flags['patreon-v3']?.dc
        || sick.flags['pf2e-automations']?.dc
        || sick.flags['core']?.dc

    let resultRoll = await actor.saves.fortitude.roll({dc: {value: dc, label: 'Retching in an attempt to recover'}})

    if (resultRoll.degreeOfSuccess >= 2) {
        await actor.decreaseCondition('sickened')
    }

    if (resultRoll.degreeOfSuccess === 3) {
        await actor.decreaseCondition('sickened')
    }
}

export async function distractingPerformance(token) {
    if (!token || !token.actor) {
        ui.notifications.info(`Select your token before using this macro`);
        return;
    }
    let actor = token.actor;
    let feat = actor.itemTypes.feat.find(f => f.sourceId === `Compendium.${game.system.id}.feats-srd.Item.4UXyMtXLaOxuH6Js`);
    if (!feat) {
        ui.notifications.warn(`${actor.name} does not have Distracting Performance feat!`);
        return;
    }
    let target = game.user.targets.first()?.actor;
    if (!target) {
        ui.notifications.info(`Select target before using this macro`);
        return;
    }

    let allies = token.scene.tokens.contents
        .filter(t => t?.actor?.isAllyOf(actor))
        .reduce((obj, v) => {
                obj[v.uuid] = v;
                return obj;
            },
            {}
        );
    if (Object.keys(allies).length === 0) {
        ui.notifications.info(`Select target before using this macro`);
        return
    }
    let allyHtml = Object.values(allies).map(t => {
        return `<option value=${t.uuid}>${t.name}</option>`;
    }).join('')

    const {variant, ally} = await foundry.applications.api.DialogV2.wait({
        window: {title: "Distracting Performance"},
        content: `
            <strong>Select variant</strong>
            <select id="variant">
                <option value="distracting-words">Distracting Words</option>
                <option value="gesture">Gesture</option>
                <option value="trick">Trick</option>
            </select>
            <strong>Skill or Attack</strong>
            <select id="ally">
                ${allyHtml}
            </select>
        `,
        buttons: [{
            action: "ok", label: "Select", icon: "<i class='fa-solid fa-hand-fist'></i>",
            callback: (event, button, form) => {
                return {
                    variant: readDialogValue(form, "#variant"),
                    ally: readDialogValue(form, "#ally"),
                }

            }
        }, {
            action: "cancel",
            label: "Cancel",
            icon: "<i class='fa-solid fa-ban'></i>",
        }],
        default: "ok"
    }, {}, {width: 600});
    if (!ally || !variant) {
        return
    }
    game.pf2e.actions.createADiversion({
        variant,
        skill: "performance",
        actors: [actor],
        callback: (data) => {
            if (data?.outcome === "criticalSuccess" || data?.outcome === "success") {
                let prefix = game.system.id === "pf2e"
                    ? "pf2e.conditionitems"
                    : "sf2e.conditions";

                const effect = {
                    type: 'effect',
                    name: `Hidden (Distracting Performance)`,
                    img: `icons/svg/circle.svg`,
                    system: {
                        tokenIcon: {show: true},
                        duration: {value: 1, unit: 'rounds', sustained: false, expiry: 'turn-end'},
                        rules: [{
                            "key": "GrantItem",
                            "onDeleteActions": {
                                "grantee": "restrict"
                            },
                            "uuid": `Compendium.${prefix}.Item.iU0fEDdBp3rXpTMC`
                        }],
                        slug: `shapeshifting-${_token.actor.id}`
                    },
                };
                if (token?.combatant?.initiative > allies[ally]?.combatant?.initiative) {
                    effect.system.duration.value = 0;
                }

                addItemToActor(allies[ally]?.actor, effect);
            }
        }
    })
}

export async function crescentSpray(token) {
    if (!token || !token.actor) {
        ui.notifications.info(`Select your token before using this macro`);
        return;
    }
    let prefix = game.system.id === "pf2e"
        ? "pf2e.actionspf2e"
        : "sf2e.actions";

    let actor = token.actor;
    let feat = actor.items.find(f => f.sourceId === `Compendium.${prefix}.Item.2XQowhfM4SfAhJaf`);
    if (!feat) {
        ui.notifications.warn(`${actor.name} does not have Crescent Spray action!`);
        return;
    }
    let target = game.user.targets.first()?.actor;
    if (!target) {
        ui.notifications.info(`Select target before using this macro`);
        return;
    }

    let weapon = actor.system.actions.find(a => a?.item?.slug === 'crescent-cross' & a?.ready)
    if (!weapon) {
        ui.notifications.warn(`${actor.name} does not have Crescent Cross weapon!`);
        return;
    }
    if (!(weapon.item?.ammo?.quantity >= 3)) {
        ui.notifications.warn(`${actor.name} does not have enough ammo for Crescent Cross!`);
        return
    }

    const {map} = await baseMapForm("Crescent Spray");

    if (map === undefined) {
        return;
    }

    await weapon.variants[map].roll({'event': eventSkipped(event)});
    await weapon.variants[map].roll({'event': eventSkipped(event)});
    await weapon.variants[map].roll({'event': eventSkipped(event)});
}

export async function setNumbersToTokens() {
    if (!isGM()) {
        return
    }

    let tokens = game.scenes.active.tokens.filter(t => t?.actor?.prototypeToken?.actorLink === false);

    const groupedByName = tokens.reduce((groups, token) => {
        const name = token.actor.name ?? "Unnamed";
        if (!groups[name]) groups[name] = [];
        groups[name].push(token);
        return groups;
    }, {});

    const filteredGroups = Object.fromEntries(
        Object.entries(groupedByName).filter(([name, list]) =>
            name !== "Unnamed" && list.length > 1
        )
    );

    let count = 0;

    let tts = Object.values(filteredGroups).flat();

    const nums = Array.from({length: 100}, (_, i) => i + 1)
        .sort(() => Math.random() - 0.5)
        .slice(0, tts.length);

    tts.forEach((t, i) => {
        let newName = t.actor.name + ` ${nums[i]}`;
        if (newName !== t.name) {
            t?.update({name: newName})
            count += 1;
        }
    })

    if (count > 0) {
        ui.notifications.info(`Were renamed ${count} tokens`)
    } else {
        ui.notifications.warn(`No one token was renamed`)
    }
}

function getAllCoordinates(x, y, width) {
    const size = canvas.dimensions.size;

    const startY = y;
    const arr = [];

    for (let i = 0; i < width; i++) {
        for (let j = 0; j < width; j++) {
            arr.push({x, y});
            y += size;
        }
        y = startY;
        x += size;
    }
    return arr
}

const newCoords = [
    {x: -1, y: 0},
    {x: -2, y: 0},
    {x: -3, y: 0},
    {x: 1, y: 0},
    {x: 2, y: 0},
    {x: 3, y: 0},

    {x: -1, y: 1},
    {x: -2, y: 1},
    {x: -3, y: 1},
    {x: 0, y: 1},
    {x: 1, y: 1},
    {x: 2, y: 1},
    {x: 3, y: 1},
    {x: -1, y: -1},
    {x: -2, y: -1},
    {x: -3, y: -1},
    {x: 0, y: -1},
    {x: 1, y: -1},
    {x: 2, y: -1},
    {x: 3, y: -1},

    {x: -1, y: 2},
    {x: -2, y: 2},
    {x: 0, y: 2},
    {x: 1, y: 2},
    {x: 2, y: 2},
    {x: -1, y: -2},
    {x: -2, y: -2},
    {x: 0, y: -2},
    {x: 1, y: -2},
    {x: 2, y: -2},

    {x: -1, y: 3},
    {x: 0, y: 3},
    {x: 1, y: 3},
    {x: -1, y: -3},
    {x: 0, y: -3},
    {x: 1, y: -3},
]

export async function changeAlliance() {

    let selectedActors = game.user.getActiveTokens().map(t => t.actor).filter(a => !!a);
    if (!selectedActors.length) {
        ui.notifications.info(`Need to select at least 1 actor`);
        return;
    }

    let {map} = await foundry.applications.api.DialogV2.wait({
        window: {title: "Change Alliance of selected actors"},
        width: 550,
        content: `<label>Select Alliance</label>
                <select id="map">
                <option value="neutral">${game.i18n.localize("PF2E.Actor.Creature.Alliance.Neutral")}</option>
                <option value="opposition">${game.i18n.localize("PF2E.Actor.Creature.Alliance.Opposition")}</option>
                <option value="party">${game.i18n.localize("PF2E.Actor.Creature.Alliance.Party")}</option>
            </select><br/>`,
        buttons: [{
            action: "ok", label: "Select", icon: "<i class='fa-solid fa-hand-fist'></i>",
            callback: (event, button, form) => {
                return {
                    map: readDialogValue(form, "#map"),
                }
            }
        }, {
            action: "cancel",
            label: "Cancel",
            icon: "<i class='fa-solid fa-ban'></i>",
        }],
        default: "ok"
    });

    if (map === undefined) {
        return;
    }

    if (map === "neutral") {
        map = null
    }

    selectedActors.forEach(actor => {
        actor.update({
            "system.details.alliance": map
        })
    })
}

export async function formUp(token) {
    if (!game.user.isGM) {
        ui.notifications.warn(translate("onlyGM"));
        return
    }
    if (!token) {
        ui.notifications.warn(translate("selectFormUp"));
        return;
    }
    let canvasDistance = canvas.dimensions?.size ?? 100
    const tokensForUpdate = [...token.actor.otherSegments, token.actor]
        .map(a => a.getActiveTokens())
        .flat()
        .filter(t => t !== token);
    const occupied = token.scene.tokens
        .filter(t => !tokensForUpdate.includes(t.object) && t.object !== token)
        .map(t => getAllCoordinates(t.x, t.y, t.width)).flat()
        .map(a => JSON.stringify(a));

    let step = canvasDistance * 2;

    let newPossibleLocations = foundry.utils.deepClone(newCoords).map(c => {
        return {
            x: token.x + c.x * step,
            cx: token.center.x + c.x * step,
            y: token.y + c.y * step,
            cy: token.center.y + c.y * step,
            width: token.document.width,
        }
    });

    let checkWalls = newPossibleLocations.filter(coo => {
        return !CONFIG.Canvas.polygonBackends.move.testCollision(token.center, {x: coo.cx, y: coo.cy}, {
            type: 'move',
            mode: 'any'
        })
    });

    let availableLocations = checkWalls.filter(target => {
        let all = getAllCoordinates(target.x, target.y, target.width)
        return all.every(a => !occupied.includes(JSON.stringify({x: a.x, y: a.y})));
    }).sort((p1, p2) => {
        const dist1 = Math.hypot(p1.x - token.x, p1.y - token.y);
        const dist2 = Math.hypot(p2.x - token.x, p2.y - token.y);
        return dist1 - dist2;
    });

    for (let i = 0; i < tokensForUpdate.length; i++) {
        if (!availableLocations.length) {
            continue
        }
        let ttt = tokensForUpdate[i];
        let nn = availableLocations.shift();
        await ttt.document.update({x: nn.x, y: nn.y})
    }
    ui.notifications.info("Troop formed Up");
}

export async function tumblingStrike(actor) {
    let target = game.user.targets.first()?.actor;

    if (!target) {
        ui.notifications.info(`Need to select target`);
        return;
    }

    const title = "Tumbling Strike";
    const targetDC = game.user.targets.first().actor?.getStatistic('reflex')?.dc;
    const dc = {
        scope: "check",
        statistic: targetDC,
        value: targetDC?.value ?? 0
    };

    let degreeOfSuccess = (await actor.skills.acrobatics.roll({
        skipDialog: rollSkipDialog(event),
        dc,
        title
    }))?.degreeOfSuccess;
    if (degreeOfSuccess === undefined || degreeOfSuccess === null) {
        return
    }

    if (degreeOfSuccess === 0) {
        return
    }

    if (degreeOfSuccess === 3) {
        await targetIsOffGuard(actor);
    }
    let weapons = actor.system.actions.filter(h => h.ready);
    let weaponOptions = weapons.map((w, i) => `<option value=${i}>${w.item.name}</option>`).join('')
    const {currentWeapon, map} = await baseAttackWeaponForm("Tumbling Strike", weaponOptions)
    if (currentWeapon === undefined) {
        return
    }
    await weapons[currentWeapon].variants[map].roll({event: eventSkipped(event)});
}
