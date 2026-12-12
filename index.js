const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, EmbedBuilder,
  GatewayIntentBits, PermissionFlagsBits, SlashCommandBuilder, ChannelType,
  StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  RoleSelectMenuBuilder, ChannelSelectMenuBuilder
} = require("discord.js");
const fs = require("node:fs");
const path = require("node:path");

const TOKEN = process.env.DISCORD_TOKEN;
const PREFIX = process.env.PREFIX || "-";
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "invites.json");
const PAGE_SIZE = 10;
const WEEK = 7 * 24 * 60 * 60 * 1000;
if (!TOKEN) { console.error("Set DISCORD_TOKEN."); process.exit(1); }
fs.mkdirSync(DATA_DIR, { recursive: true });

function load() {
  try { const d = JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); return d && d.guilds ? d : { guilds: {} }; }
  catch { return { guilds: {} }; }
}
let db = load();
let saveChain = Promise.resolve();
function save() {
  const snapshot = JSON.stringify(db, null, 2);
  saveChain = saveChain.then(async () => {
    const tmp = DATA_FILE + ".tmp";
    await fs.promises.writeFile(tmp, snapshot);
    await fs.promises.rename(tmp, DATA_FILE);
  }).catch(e => console.error("Save failed:", e));
  return saveChain;
}
function gd(id) {
  db.guilds[id] ??= { config: {}, users: {}, invitees: {} };
  const g = db.guilds[id];
  g.config ??= {}; g.users ??= {}; g.invitees ??= {};
  return g;
}
function ud(gid, uid) {
  const users = gd(gid).users;
  users[uid] ??= { invites: 0, joins: 0, leaves: 0, fake: 0, rejoins: 0, active: false, lastLeave: 0, invitedBy: null, joinTimes: [], rejoinTimes: [] };
  const u = users[uid];
  u.joinTimes ??= []; u.rejoinTimes ??= [];
  return u;
}
function prefixFor(guildId) { return gd(guildId).config.prefix || PREFIX; }
function embedColor(guildId) { const raw = gd(guildId).config.embedColor || "#2dd4bf"; return /^#[0-9a-f]{6}$/i.test(raw) ? parseInt(raw.slice(1), 16) : 0x2dd4bf; }
function staff(member) {
  return member.permissions.has(PermissionFlagsBits.ManageGuild) || member.permissions.has(PermissionFlagsBits.Administrator);
}
function canManageInviteCredits(guildId, member) {
  return member.permissions.has(PermissionFlagsBits.Administrator);
}
function recent(list) { return (list || []).filter(t => Date.now() - t <= WEEK).length; }
function getStats(gid, uid) {
  const u = ud(gid, uid);
  return { invites: Math.max(0, u.invites), joins: u.joins, leaves: u.leaves, fake: u.fake, rejoins: recent(u.rejoinTimes) };
}
function profile(member, requester) {
  const s = getStats(member.guild.id, member.id);
  const cfg = gd(member.guild.id).config;
  const description = (cfg.inviteDescription || "❯❯ **{user}** has **{invites}** invites").replaceAll("{user}", member.user.tag).replaceAll("{invites}", String(s.invites)).replaceAll("{joins}", String(s.joins)).replaceAll("{leaves}", String(s.leaves)).replaceAll("{fake}", String(s.fake)).replaceAll("{rejoins}", String(s.rejoins));
  return new EmbedBuilder().setColor(embedColor(member.guild.id)).setTitle(cfg.inviteTitle || "Invite log")
    .setDescription(description)
    .addFields(
      { name: "Joins", value: String(s.joins), inline: true },
      { name: "Left", value: String(s.leaves), inline: true },
      { name: "Fake", value: String(s.fake), inline: true },
      { name: "Rejoins (7d)", value: String(s.rejoins), inline: true }
    ).setThumbnail(member.displayAvatarURL({ extension: "png", size: 256 }))
    .setFooter({ text: "Requested by " + requester.tag }).setTimestamp();
}
async function memberFrom(guild, user) {
  if (!user) return null;
  return guild.members.fetch(user.id).catch(() => null);
}
async function leaderboard(guild, page) {
  const rows = Object.entries(gd(guild.id).users).map(([id, u]) => ({
    id, invites: Math.max(0, u.invites || 0), joins: u.joins || 0,
    leaves: u.leaves || 0, fake: u.fake || 0, rejoins: recent(u.rejoinTimes)
  })).filter(x => x.invites || x.joins || x.leaves || x.fake)
    .sort((a, b) => b.invites - a.invites || b.joins - a.joins);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const p = Math.max(0, Math.min(page, pages - 1));
  const chunk = rows.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE);
  const lines = await Promise.all(chunk.map(async (x, i) => {
    const m = await guild.members.fetch(x.id).catch(() => null);
    return "**#" + (p * PAGE_SIZE + i + 1) + "** " + (m ? "@" + m.user.username : "<@" + x.id + ">") +
      " — **" + x.invites + "** Invites (" + x.joins + " Joins, " + x.leaves + " Leaves, " + x.fake + " Fakes, " + x.rejoins + " Rejoins)";
  }));
  const cfg = gd(guild.id).config;
  const embed = new EmbedBuilder().setColor(embedColor(guild.id)).setTitle(cfg.leaderboardTitle || "Invite Leaderboard")
    .setDescription(lines.join("\n") || "No invite activity yet.")
    .setFooter({ text: "Page " + (p + 1) + "/" + pages }).setTimestamp();
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("lb_first").setEmoji("⏮️").setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
    new ButtonBuilder().setCustomId("lb_prev").setEmoji("◀️").setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
    new ButtonBuilder().setCustomId("lb_stop").setEmoji("⏹️").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("lb_next").setEmoji("▶️").setStyle(ButtonStyle.Secondary).setDisabled(p >= pages - 1),
    new ButtonBuilder().setCustomId("lb_last").setEmoji("⏭️").setStyle(ButtonStyle.Secondary).setDisabled(p >= pages - 1)
  );
  return { embeds: [embed], components: [buttons] };
}
async function inviteList(guild, target, page) {
  const ids = gd(guild.id).invitees[target.id] || [];
  const pages = Math.max(1, Math.ceil(ids.length / PAGE_SIZE));
  const p = Math.max(0, Math.min(page, pages - 1));
  const slice = ids.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE);
  const lines = await Promise.all(slice.map(async (id, i) => {
    const m = await guild.members.fetch(id).catch(() => null);
    return "**#" + (p * PAGE_SIZE + i + 1) + "** • " + (m ? m.user.tag : "<@" + id + ">") + (m ? "" : " (left server)");
  }));
  const cfg = gd(guild.id).config;
  const embed = new EmbedBuilder().setColor(embedColor(guild.id))
    .setTitle((cfg.inviteListTitle || "Invited list of {user}").replaceAll("{user}", target.user.tag))
    .setDescription(lines.join("\n") || "No invited players recorded.")
    .setFooter({ text: "Page " + (p + 1) + "/" + pages });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("il_first_" + target.id).setEmoji("⏮️").setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
    new ButtonBuilder().setCustomId("il_prev_" + target.id).setEmoji("◀️").setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
    new ButtonBuilder().setCustomId("il_stop_" + target.id).setEmoji("⏹️").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("il_next_" + target.id).setEmoji("▶️").setStyle(ButtonStyle.Secondary).setDisabled(p >= pages - 1),
    new ButtonBuilder().setCustomId("il_last_" + target.id).setEmoji("⏭️").setStyle(ButtonStyle.Secondary).setDisabled(p >= pages - 1)
  );
  return { embeds: [embed], components: [row] };
}
async function snapshot(guild) {
  try {
    const list = await guild.invites.fetch();
    return new Map(list.map(i => [i.code, { uses: i.uses || 0, inviter: i.inviter?.id || null }]));
  } catch (e) { console.warn("Invite read failed in " + guild.id + ": " + e.message); return new Map(); }
}
const inviteCache = new Map();
const locks = new Map();
async function usedInvite(guild) {
  const old = inviteCache.get(guild.id) || new Map();
  const now = await snapshot(guild);
  inviteCache.set(guild.id, now);
  const hits = [];
  for (const [code, item] of now) if (item.uses > (old.get(code)?.uses || 0)) hits.push(item);
  return hits.length === 1 ? hits[0] : null;
}
async function serial(gid, fn) {
  const prior = locks.get(gid) || Promise.resolve();
  let release;
  const gate = new Promise(r => { release = r; });
  const tail = prior.then(() => gate);
  locks.set(gid, tail);
  await prior;
  try { await fn(); } finally { release(); if (locks.get(gid) === tail) locks.delete(gid); }
}
async function onJoin(member) {
  await serial(member.guild.id, async () => {
    const invite = await usedInvite(member.guild);
    const g = gd(member.guild.id), u = ud(member.guild.id, member.id), now = Date.now();
    const rejoin = Boolean(u.lastLeave && now - u.lastLeave <= WEEK);
    const fake = now - member.user.createdTimestamp < WEEK;
    u.joins++; u.active = true; u.joinTimes.push(now);
    if (rejoin) { u.rejoins++; u.rejoinTimes.push(now); }
    if (fake) u.fake++;
    if (invite?.inviter && !fake) {
      u.invitedBy = invite.inviter;
      const inviter = ud(member.guild.id, invite.inviter);
      inviter.invites++;
      g.invitees[invite.inviter] ??= [];
      if (!g.invitees[invite.inviter].includes(member.id)) g.invitees[invite.inviter].push(member.id);
    }
    const cfg = g.config;
    const unverified = cfg.unverifiedRoleId && member.guild.roles.cache.get(cfg.unverifiedRoleId);
    const botRole = cfg.botRoleId && member.guild.roles.cache.get(cfg.botRoleId);
    if (member.user.bot) {
      if (botRole) await member.roles.add(botRole).catch(e => console.error("Bot role assignment:", e.message));
    } else if (unverified) {
      await member.roles.add(unverified).catch(e => console.error("Unverified role assignment:", e.message));
    }
    await save();
    const logChannel = cfg.logChannelId && member.guild.channels.cache.get(cfg.logChannelId);
    if (logChannel?.isTextBased()) {
      const embed = new EmbedBuilder().setColor(embedColor(member.guild.id)).setTitle(cfg.joinLogTitle || "Invite log")
        .setDescription((cfg.joinLogText || "<@{member}> joined.\\n{inviter}").replaceAll("{member}", member.id).replaceAll("{inviter}", invite?.inviter ? "Invited by <@" + invite.inviter + ">" : "Invite used: unknown"))
        .setThumbnail(member.displayAvatarURL({ extension: "png", size: 256 }))
        .addFields(
          { name: "Joins", value: String(u.joins), inline: true },
          { name: "Left", value: String(u.leaves), inline: true },
          { name: "Fake", value: String(u.fake), inline: true },
          { name: "Rejoins (7d)", value: String(recent(u.rejoinTimes)), inline: true }
        );
      logChannel.send({ embeds: [embed] }).catch(() => {});
    }
  });
}
async function onLeave(member) {
  const u = ud(member.guild.id, member.id);
  if (!u.active) return;
  u.active = false; u.leaves++; u.lastLeave = Date.now();
  if (u.invitedBy) {
    const inviter = ud(member.guild.id, u.invitedBy);
    inviter.invites = Math.max(0, inviter.invites - 1);
  }
  await save();
}
function adminOnly(interaction) {
  return interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
}
async function setConfig(interaction, key, value) {
  gd(interaction.guildId).config[key] = value;
  await save();
  return interaction.reply({ content: "Saved **" + key + "** configuration.", ephemeral: true });
}
const PANEL_SETTINGS = {
  prefix: { label: "Server prefix", type: "text", title: "Change server prefix", placeholder: "Example: !", max: 3 },
  "embed-color": { label: "Embed color", type: "text", title: "Change embed color", placeholder: "#8B5CF6", max: 7 },
  "admin-role": { label: "Invite admin role", type: "role" },
  "invite-title": { label: "Invite embed title", type: "text", title: "Change invite title", placeholder: "Invite log", max: 256 },
  "invite-description": { label: "Invite embed description", type: "text", title: "Change invite description", placeholder: "Use {user}, {invites}, {joins}, {leaves}, {fake}, {rejoins}", max: 4000, paragraph: true },
  "invitelist-title": { label: "Invite list title", type: "text", title: "Change invite list title", placeholder: "Invited list of {user}", max: 256 },
  "leaderboard-title": { label: "Leaderboard title", type: "text", title: "Change leaderboard title", placeholder: "Invite Leaderboard", max: 256 },
  "verification-title": { label: "Verification title", type: "text", title: "Change verification title", placeholder: "Server Verification", max: 256 },
  "verification-text": { label: "Verification message", type: "text", title: "Change verification message", placeholder: "Click the button below to verify", max: 1000, paragraph: true },
  "verify-button": { label: "Verify button text", type: "text", title: "Change verify button text", placeholder: "Verify", max: 80 },
  "join-log-title": { label: "Join log title", type: "text", title: "Change join log title", placeholder: "Invite log", max: 256 },
  "join-log-text": { label: "Join log message", type: "text", title: "Change join log message", placeholder: "Use {member} and {inviter}", max: 4000, paragraph: true },
  "verify-channel": { label: "Verification channel", type: "channel" },
  "unverified-role": { label: "Unverified role", type: "role" },
  "member-role": { label: "Member role", type: "role" },
  "verified-role": { label: "Verified role", type: "role" },
  "bot-role": { label: "Bot role", type: "role" },
  "log-channel": { label: "Join log channel", type: "channel" }
};
function panelHome(guildId) {
  const menu = new StringSelectMenuBuilder().setCustomId("panel_setting_select")
    .setPlaceholder("Choose a setting to customize")
    .addOptions(Object.entries(PANEL_SETTINGS).map(([value, item]) => ({
      label: item.label, value, description: "Customize " + item.label.toLowerCase()
    })));
  return {
    embeds: [new EmbedBuilder().setColor(embedColor(guildId)).setTitle("Invite Bot Control Panel")
      .setDescription("Select a setting below to customize your server's invite and verification system. Changes are saved automatically.")],
    components: [new ActionRowBuilder().addComponents(menu)]
  };
}
async function savePanelSetting(interaction, setting, value) {
  const configKeys = {
    prefix: "prefix", "embed-color": "embedColor", "admin-role": "inviteAdminRoleId",
    "invite-title": "inviteTitle", "invite-description": "inviteDescription",
    "invitelist-title": "inviteListTitle", "leaderboard-title": "leaderboardTitle",
    "verification-title": "verificationTitle", "verification-text": "verificationText",
    "verify-button": "verifyButtonLabel", "join-log-title": "joinLogTitle",
    "join-log-text": "joinLogText", "verify-channel": "verifyChannelId",
    "unverified-role": "unverifiedRoleId", "member-role": "memberRoleId",
    "verified-role": "verifiedRoleId", "bot-role": "botRoleId", "log-channel": "logChannelId"
  };
  if (setting === "embed-color") {
    if (!/^#?[0-9a-f]{6}$/i.test(value)) {
      const payload = { content: "Use a six-digit hex color, such as #8B5CF6.", components: [], embeds: [] };
      if (interaction.isModalSubmit()) return interaction.reply({ ...payload, ephemeral: true });
      return interaction.update(payload);
    }
    if (!value.startsWith("#")) value = "#" + value;
  }
  const key = configKeys[setting];
  if (!key) throw new Error("Unknown panel setting.");
  gd(interaction.guildId).config[key] = value;
  await save();
  let message = "Saved **" + PANEL_SETTINGS[setting].label + "**.";
  if (setting === "verify-channel") {
    const channel = await interaction.guild.channels.fetch(value);
    const cfg = gd(interaction.guildId).config;
    const embed = new EmbedBuilder().setColor(embedColor(interaction.guildId))
      .setTitle(cfg.verificationTitle || "Server Verification")
      .setDescription(cfg.verificationText || "Click the button below to verify and unlock the server.");
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("verify_member")
      .setLabel(cfg.verifyButtonLabel || "Verify").setStyle(ButtonStyle.Success));
    await channel.send({ embeds: [embed], components: [row] });
    message += " Verification panel posted in " + channel.toString() + ".";
  }
  if (interaction.isModalSubmit()) return interaction.reply({ content: message, ephemeral: true });
  return interaction.update({ content: message, embeds: [], components: [] });
}
function buildCommands() {
  const invite = new SlashCommandBuilder().setName("invite").setDescription("Show invite statistics")
    .addUserOption(o => o.setName("user").setDescription("Member to check"));
  const shortInvite = new SlashCommandBuilder().setName("i").setDescription("Show your invite statistics")
    .addUserOption(o => o.setName("user").setDescription("Member to check"));
  const list = new SlashCommandBuilder().setName("invitelist").setDescription("List members invited by a user")
    .addUserOption(o => o.setName("user").setDescription("Inviter").setRequired(true));
  const board = new SlashCommandBuilder().setName("leaderboard").setDescription("Show invite leaderboard")
    .addSubcommand(s => s.setName("invites").setDescription("Show the invite leaderboard"));
  const add = new SlashCommandBuilder().setName("addinvites").setDescription("Add credited invites")
    .addUserOption(o => o.setName("user").setDescription("Member").setRequired(true))
    .addIntegerOption(o => o.setName("amount").setDescription("Number to add").setMinValue(1).setMaxValue(100000));
  const clear = new SlashCommandBuilder().setName("clearinvites").setDescription("Clear a member's invite data")
    .addUserOption(o => o.setName("user").setDescription("Member").setRequired(true));
  const setting = new SlashCommandBuilder().setName("setting").setDescription("Customize invite and verification settings")
    .addSubcommand(s => s.setName("verify-channel").setDescription("Set verification channel")
      .addChannelOption(o => o.setName("channel").setDescription("Verification channel").addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand(s => s.setName("unverified-role").setDescription("Set role given to new members")
      .addRoleOption(o => o.setName("role").setDescription("Unverified role").setRequired(true)))
    .addSubcommand(s => s.setName("member-role").setDescription("Set member role after verification")
      .addRoleOption(o => o.setName("role").setDescription("Member role").setRequired(true)))
    .addSubcommand(s => s.setName("verified-role").setDescription("Set verified role after verification")
      .addRoleOption(o => o.setName("role").setDescription("Verified role").setRequired(true)))
    .addSubcommand(s => s.setName("bot-role").setDescription("Set role assigned only to bots")
      .addRoleOption(o => o.setName("role").setDescription("Bot role").setRequired(true)))
    .addSubcommand(s => s.setName("log-channel").setDescription("Set invite join/leave log channel")
      .addChannelOption(o => o.setName("channel").setDescription("Log channel").addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand(s => s.setName("verification-text").setDescription("Set verification embed text")
      .addStringOption(o => o.setName("text").setDescription("Message shown above Verify button").setMaxLength(1000).setRequired(true)))
    .addSubcommand(s => s.setName("verification-title").setDescription("Set verification title").addStringOption(o => o.setName("text").setDescription("Title").setMaxLength(256).setRequired(true)))
    .addSubcommand(s => s.setName("verify-button").setDescription("Set Verify button label").addStringOption(o => o.setName("text").setDescription("Button label").setMaxLength(80).setRequired(true)))
    .addSubcommand(s => s.setName("embed-color").setDescription("Set embed color").addStringOption(o => o.setName("hex").setDescription("Hex color, e.g. #8B5CF6").setRequired(true)))
    .addSubcommand(s => s.setName("invite-title").setDescription("Set invite statistics title").addStringOption(o => o.setName("text").setDescription("Title").setMaxLength(256).setRequired(true)))
    .addSubcommand(s => s.setName("invite-description").setDescription("Set invite statistics description").addStringOption(o => o.setName("text").setDescription("Tokens: {user} {invites} {joins} {leaves} {fake} {rejoins}").setMaxLength(4000).setRequired(true)))
    .addSubcommand(s => s.setName("invitelist-title").setDescription("Set invite list title").addStringOption(o => o.setName("text").setDescription("Token: {user}").setMaxLength(256).setRequired(true)))
    .addSubcommand(s => s.setName("leaderboard-title").setDescription("Set leaderboard title").addStringOption(o => o.setName("text").setDescription("Title").setMaxLength(256).setRequired(true)))
    .addSubcommand(s => s.setName("join-log-title").setDescription("Set join log title").addStringOption(o => o.setName("text").setDescription("Title").setMaxLength(256).setRequired(true)))
    .addSubcommand(s => s.setName("join-log-text").setDescription("Set join log message").addStringOption(o => o.setName("text").setDescription("Tokens: {member} and {inviter}").setMaxLength(4000).setRequired(true)))
    .addSubcommand(s => s.setName("prefix").setDescription("Set server prefix").addStringOption(o => o.setName("value").setDescription("Prefix, e.g. !").setMinLength(1).setMaxLength(3).setRequired(true)))
    .addSubcommand(s => s.setName("admin-role").setDescription("Set the only role allowed to add or clear invites")
      .addRoleOption(o => o.setName("role").setDescription("Invite administrator role").setRequired(true)));
  const panel = new SlashCommandBuilder().setName("panel").setDescription("Open the administrator invite and verification control panel");
  const setup = new SlashCommandBuilder().setName("setup").setDescription("Configure command channel restrictions")
    .addSubcommandGroup(g => g.setName("invitecheck").setDescription("Invite command channel")
      .addSubcommand(s => s.setName("channel").setDescription("Set the only channel for member invite commands")
        .addChannelOption(o => o.setName("channel").setDescription("Allowed channel").addChannelTypes(ChannelType.GuildText).setRequired(true))));
  return [invite, shortInvite, list, board, add, clear, setting, panel, setup].map(x => x.toJSON());
}
const client = new Client({ intents: [
  GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildInvites,
  GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent
] });
client.once("ready", async () => {
  console.log("Logged in as " + client.user.tag);
  for (const guild of client.guilds.cache.values()) {
    inviteCache.set(guild.id, await snapshot(guild));
    await guild.commands.set(buildCommands()).catch(e => console.error("Command registration failed:", e.message));
  }
});
client.on("guildCreate", async guild => {
  inviteCache.set(guild.id, await snapshot(guild));
  await guild.commands.set(buildCommands()).catch(console.error);
});
client.on("inviteCreate", async i => inviteCache.set(i.guild.id, await snapshot(i.guild)));
client.on("inviteDelete", async i => inviteCache.set(i.guild.id, await snapshot(i.guild)));
client.on("guildMemberAdd", onJoin);
client.on("guildMemberRemove", onLeave);

client.on("interactionCreate", async interaction => {
  try {
    if (interaction.isStringSelectMenu() && interaction.customId === "panel_setting_select") {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use this panel.", ephemeral: true });
      const setting = interaction.values[0];
      const config = PANEL_SETTINGS[setting];
      if (!config) return interaction.reply({ content: "Unknown panel setting.", ephemeral: true });
      if (config.type === "text") {
        const modal = new ModalBuilder().setCustomId("panel_modal:" + setting).setTitle(config.title);
        const input = new TextInputBuilder().setCustomId("panel_value").setLabel(config.label)
          .setStyle(config.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
          .setRequired(true).setMaxLength(config.max).setPlaceholder(config.placeholder || "");
        const current = gd(interaction.guildId).config[({
          prefix: "prefix", "embed-color": "embedColor", "invite-title": "inviteTitle",
          "invite-description": "inviteDescription", "invitelist-title": "inviteListTitle",
          "leaderboard-title": "leaderboardTitle", "verification-title": "verificationTitle",
          "verification-text": "verificationText", "verify-button": "verifyButtonLabel",
          "join-log-title": "joinLogTitle", "join-log-text": "joinLogText"
        })[setting]];
        if (current) input.setValue(String(current).slice(0, config.max));
        modal.addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
      }
      if (config.type === "role") {
        const menu = new RoleSelectMenuBuilder().setCustomId("panel_role:" + setting)
          .setPlaceholder("Select " + config.label.toLowerCase()).setMinValues(1).setMaxValues(1);
        return interaction.update({ content: "Choose the role for **" + config.label + "**.", embeds: [], components: [new ActionRowBuilder().addComponents(menu)] });
      }
      if (config.type === "channel") {
        const menu = new ChannelSelectMenuBuilder().setCustomId("panel_channel:" + setting)
          .setPlaceholder("Select " + config.label.toLowerCase()).setChannelTypes(ChannelType.GuildText)
          .setMinValues(1).setMaxValues(1);
        return interaction.update({ content: "Choose the channel for **" + config.label + "**.", embeds: [], components: [new ActionRowBuilder().addComponents(menu)] });
      }
    }
    if ((interaction.isRoleSelectMenu() && interaction.customId.startsWith("panel_role:")) ||
        (interaction.isChannelSelectMenu() && interaction.customId.startsWith("panel_channel:"))) {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use this panel.", ephemeral: true });
      const [kind, setting] = interaction.customId.split(":");
      const value = interaction.values[0];
      return savePanelSetting(interaction, setting, value);
    }
    if (interaction.isModalSubmit() && interaction.customId.startsWith("panel_modal:")) {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use this panel.", ephemeral: true });
      const setting = interaction.customId.slice("panel_modal:".length);
      return savePanelSetting(interaction, setting, interaction.fields.getTextInputValue("panel_value"));
    }
    if (interaction.isButton()) {
      if (interaction.customId === "verify_member") {
        const cfg = gd(interaction.guildId).config;
        const member = await interaction.guild.members.fetch(interaction.user.id);
        if (member.user.bot) return interaction.reply({ content: "Bots cannot use member verification.", ephemeral: true });
        const roleIds = [cfg.memberRoleId, cfg.verifiedRoleId].filter(Boolean);
        const unverified = cfg.unverifiedRoleId;
        if (!roleIds.length) return interaction.reply({ content: "Verification roles are not configured. Ask an administrator.", ephemeral: true });
        if (unverified) await member.roles.remove(unverified).catch(() => {});
        await member.roles.add(roleIds).catch(e => { throw new Error("Could not assign roles. Check bot role hierarchy and permissions: " + e.message); });
        return interaction.reply({ content: "You are verified. Welcome!", ephemeral: true });
      }
      if (interaction.customId.startsWith("lb_")) {
        const match = interaction.message.embeds[0]?.footer?.text.match(/Page (\d+)\/(\d+)/);
        const cur = Number(match?.[1] || 1) - 1, last = Number(match?.[2] || 1) - 1;
        if (interaction.customId === "lb_stop") return interaction.update({ components: [] });
        let p = cur;
        if (interaction.customId === "lb_first") p = 0;
        if (interaction.customId === "lb_prev") p--;
        if (interaction.customId === "lb_next") p++;
        if (interaction.customId === "lb_last") p = last;
        return interaction.update(await leaderboard(interaction.guild, p));
      }
      if (interaction.customId.startsWith("il_")) {
        const parts = interaction.customId.split("_"), action = parts[1], ownerId = parts[2];
        const match = interaction.message.embeds[0]?.footer?.text.match(/Page (\d+)\/(\d+)/);
        const cur = Number(match?.[1] || 1) - 1, last = Number(match?.[2] || 1) - 1;
        if (action === "stop") return interaction.update({ components: [] });
        let p = cur;
        if (action === "first") p = 0;
        if (action === "prev") p--;
        if (action === "next") p++;
        if (action === "last") p = last;
        const target = await interaction.guild.members.fetch(ownerId).catch(() => null);
        if (!target) return interaction.reply({ content: "Inviter is no longer in this server.", ephemeral: true });
        return interaction.update(await inviteList(interaction.guild, target, p));
      }
    }
    if (!interaction.isChatInputCommand()) return;
    const name = interaction.commandName;
    if (name === "panel") {
      if (!adminOnly(interaction)) return interaction.reply({ content: "Only server Administrators can use /panel.", ephemeral: true });
      return interaction.reply({ ...panelHome(interaction.guildId), ephemeral: true });
    }
    const configuredChannel = gd(interaction.guildId).config.inviteCommandChannelId;
    if (configuredChannel && interaction.channelId !== configuredChannel && !adminOnly(interaction)) {
      return interaction.reply({ content: "Commands are available in <#" + configuredChannel + "> only. Administrators can use commands anywhere.", ephemeral: true });
    }
    if (name === "i" || name === "invite") {
      const target = await memberFrom(interaction.guild, interaction.options.getUser("user") || interaction.user);
      if (!target) return interaction.reply({ content: "Member not found.", ephemeral: true });
      return interaction.reply({ embeds: [profile(target, interaction.user)] });
    }
    if (name === "invitelist") {
      const target = await memberFrom(interaction.guild, interaction.options.getUser("user", true));
      if (!target) return interaction.reply({ content: "Member not found.", ephemeral: true });
      return interaction.reply(await inviteList(interaction.guild, target, 0));
    }
    if (name === "leaderboard" && interaction.options.getSubcommand() === "invites") return interaction.reply(await leaderboard(interaction.guild, 0));
    if (name === "addinvites" || name === "clearinvites") {
      const actor = await interaction.guild.members.fetch(interaction.user.id);
      if (!canManageInviteCredits(interaction.guildId, actor)) {
        const roleId = gd(interaction.guildId).config.inviteAdminRoleId;
        return interaction.reply({ content: roleId ? "You need the configured Invite Admin role to use this command." : "An administrator must configure the Invite Admin role before this command can be used.", ephemeral: true });
      }
      const target = interaction.options.getUser("user", true);
      const d = ud(interaction.guildId, target.id);
      if (name === "addinvites") {
        const amount = interaction.options.getInteger("amount") || 1;
        d.invites += amount; await save();
        return interaction.reply({ content: "Added " + amount + " invite(s) to <@" + target.id + ">. Total: **" + d.invites + "**." });
      }
      d.invites = 0; d.joins = 0; d.leaves = 0; d.fake = 0; d.rejoins = 0;
      d.joinTimes = []; d.rejoinTimes = []; d.invitedBy = null;
      gd(interaction.guildId).invitees[target.id] = [];
      await save();
      return interaction.reply({ content: "Cleared all invite statistics and invited-player history for <@" + target.id + ">." });
    }
    if (name === "setting") {
      if (!adminOnly(interaction)) return interaction.reply({ content: "You need Administrator permission.", ephemeral: true });
      const sub = interaction.options.getSubcommand();
      const channel = interaction.options.getChannel("channel");
      const role = interaction.options.getRole("role");
      const text = interaction.options.getString("text");
      const hex = interaction.options.getString("hex");
      const prefixValue = interaction.options.getString("value");
      const keys = {
        "verify-channel": ["verifyChannelId", channel?.id],
        "unverified-role": ["unverifiedRoleId", role?.id],
        "member-role": ["memberRoleId", role?.id],
        "verified-role": ["verifiedRoleId", role?.id],
        "bot-role": ["botRoleId", role?.id],
        "log-channel": ["logChannelId", channel?.id],
        "verification-text": ["verificationText", text],
        "verification-title": ["verificationTitle", text],
        "verify-button": ["verifyButtonLabel", text],
        "embed-color": ["embedColor", hex],
        "invite-title": ["inviteTitle", text],
        "invite-description": ["inviteDescription", text],
        "invitelist-title": ["inviteListTitle", text],
        "leaderboard-title": ["leaderboardTitle", text],
        "join-log-title": ["joinLogTitle", text],
        "join-log-text": ["joinLogText", text],
        "prefix": ["prefix", prefixValue],
        "admin-role": ["inviteAdminRoleId", role?.id]
      };
      if (sub === "embed-color" && !/^#?[0-9a-f]{6}$/i.test(hex || "")) return interaction.reply({ content: "Use a six-digit hex color such as #8B5CF6.", ephemeral: true });
      if (sub === "embed-color" && !hex.startsWith("#")) keys[sub][1] = "#" + hex;
      const [key, value] = keys[sub];
      if (sub === "verify-channel") {
        const cfg = gd(interaction.guildId).config; cfg[key] = value; await save();
        const embed = new EmbedBuilder().setColor(embedColor(interaction.guildId)).setTitle(cfg.verificationTitle || "Server Verification")
          .setDescription(cfg.verificationText || "Click the button below to verify and unlock the server.");
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("verify_member").setLabel(cfg.verifyButtonLabel || "Verify").setStyle(ButtonStyle.Success));
        await channel.send({ embeds: [embed], components: [row] });
        return interaction.reply({ content: "Verification channel saved and verification panel posted in " + channel.toString() + ".", ephemeral: true });
      }
      return setConfig(interaction, key, value);
    }
    if (name === "setup") {
      if (!adminOnly(interaction)) return interaction.reply({ content: "You need Administrator permission.", ephemeral: true });
      const channel = interaction.options.getChannel("channel", true);
      gd(interaction.guildId).config.inviteCommandChannelId = channel.id;
      await save();
      return interaction.reply({ content: "Member invite commands are now restricted to " + channel.toString() + ". Administrators can use them anywhere.", ephemeral: true });
    }
  } catch (error) {
    console.error("Interaction error:", error);
    const payload = { content: "Something went wrong: " + error.message, ephemeral: true };
    if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
    else await interaction.reply(payload).catch(() => {});
  }
});

client.on("messageCreate", async message => {
  if (!message.guild || message.author.bot) return;
  const activePrefix = prefixFor(message.guild.id);
  if (!message.content.startsWith(activePrefix)) return;
  const args = message.content.slice(activePrefix.length).trim().split(/\s+/);
  const cmd = (args.shift() || "").toLowerCase();
  const cfg = gd(message.guild.id).config;
  if (cfg.inviteCommandChannelId && message.channel.id !== cfg.inviteCommandChannelId && !isStaffMessage(message)) {
    return message.reply("Use invite commands in <#" + cfg.inviteCommandChannelId + ">.");
  }
  if (cmd === "i" || cmd === "invitelist") {
    const target = message.mentions.members.first() || (args[0] ? await message.guild.members.fetch(args[0].replace(/[<@!>]/g, "")).catch(() => null) : message.member);
    if (!target) return message.reply("Member not found.");
    if (cmd === "i") return message.reply({ embeds: [profile(target, message.author)] });
    return message.reply(await inviteList(message.guild, target, 0));
  }
  if (cmd === "leaderboard" && (args[0] || "").toLowerCase() === "invites") return message.reply(await leaderboard(message.guild, 0));
  if (cmd === "addinvites" || cmd === "clearinvites") {
    if (!canManageInviteCredits(message.guild.id, message.member)) {
      return message.reply(gd(message.guild.id).config.inviteAdminRoleId
        ? "You need the configured Invite Admin role to use this command."
        : "An administrator must configure the Invite Admin role before this command can be used.");
    }
    const target = message.mentions.members.first() || (args[0] ? await message.guild.members.fetch(args[0].replace(/[<@!>]/g, "")).catch(() => null) : null);
    if (!target) return message.reply("Mention a server member.");
    const d = ud(message.guild.id, target.id);
    if (cmd === "addinvites") {
      const amount = args[1] === undefined ? 1 : Number(args[1]);
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > 100000) return message.reply("Amount must be 1–100000.");
      d.invites += amount; await save();
      return message.reply("Added " + amount + " invite(s) to <@" + target.id + ">.");
    }
    d.invites = 0; d.joins = 0; d.leaves = 0; d.fake = 0; d.rejoins = 0;
    d.joinTimes = []; d.rejoinTimes = []; d.invitedBy = null;
    gd(message.guild.id).invitees[target.id] = [];
    await save();
    return message.reply("Cleared invite data for <@" + target.id + ">.");
  }
});
function isStaffMessage(message) { return staff(message.member); }

client.login(TOKEN);
