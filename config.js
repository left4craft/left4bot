/**
 * Discord BOT and WEBHOOK tokens,
 * SQL database credentials,
 * and Redis credentials
 * are located in .env (copy env.txt)
 */

module.exports = {
	/**
	 * General
	 */
	name: 'Left4Craft',
	color: {
		success: 0x4CAF50, // for embeds
		fail: 0xD65A49
	},
	ip: 'mc.left4craft.com',
	guild_id: '424571587413540874',
	activities: ['Minecraft', 'on mc.left4craft.com', 'with nuclear launch codes', 'Minecraft on mc.left4craft.com'],
	activity_types: ['PLAYING', 'PLAYING', 'PLAYING', 'PLAYING'],
	cooldown: 3,// default (in seconds), can be different for each command

	/**
	 * Logs
	 */
	debug: false,
	log_dm: false,
	log_general: true,
	log_chan_id: '425382138037403658',

	/**
	 * Basic bot features
	 */
	client_id: '425381177646383124',
	welcome_chan_id: '424571587413540876',
	poll_chan_id: '697485686688710786',
	suggestion_chan_id: '734407921311416331',
	count_chan_id: '779454172826697728',
	subscription_roles: {
		status: {
			title: 'Status notifications',
			description: 'Get mentioned when Left4Status posts a status update to <#701035082240229477>.',
			role: '701904205144653886',
			id: 'status'
		},
		announcements: {
			title: 'Minor announcements',
			description: 'Get mentioned when there is an announcement that is important but doesn\'t warrant tagging everyone',
			role: '730811314796101632',
			id: 'announcements'
		},
		polls: {
			title: 'Polls',
			description: 'Get mentioned when there is a poll',
			role: '734428253552640001',
			id: 'polls'
		}
	},

	/**
	 * Voting streaks leaderboard
	 */
	leaderboard_chan_id: '1587674328164728976', // a channel only the bot writes in. null = off
	leaderboard_update_interval: 300, // in seconds

	/**
	 * Status
	 */
	status_update_interval: 60, // in seconds
	status_api_url: process.env.LEFT4STATUS_API_URL, // optional read API base or status-config.json URL
	status_cat_id: '697518406013812837',
	status_page: 'https://status.left4craft.com',
	status_page_pretty: 'status.left4craft.com',

	/**
	 * Chat bridge
	 */
	chat_bridge_chan_id: '424870757860900865',
	chat_webhook_id: '602334307503177729', // webhook token is in ENV
	socialspy_chan_id: '828041424293331025',
	admin_chan_id: '526562171472183296',

	/**
	 * Punish sync
	 */
	update_punishment_interval: 60, // how often to check whether to mute / unmute people, in seconds
	muted_channel_id: '587122816797769788',
	support_channel_id: '424868800509509633',
	litebans_base_url: 'https://www.left4craft.com/punishments/for/', // WITH trailing slash

	/**
	 * Role sync
	 */
	rank_colors: {
		'guest': '&7',
		'user': '&e',
		'user+': '&e',
		'donor': '&b',
		'patron': '&c',
		'patron+': '&d',
		'builder': '&2',
		'hbuilder': '&2',
		'helper': '&a',
		'moderator': '&9',
		'admin': '&3',
		'owner': '&4'
	},
	in_game_ranks: {
		'guest': '429026758692438038',
		'user': '424866580141441026',
		'user+': '424866910870437898',
		'donor': '424867041426538496',
		'patron': '426469168171319297',
		'patron+': '424867110041288716',
		'builder': '424867526481281024',
		'hbuilder': '735124508339470436',
		'helper': '424867726511570955',
		'moderator': '424867915226021888',
		'admin': '424868133967364096',
		'owner': '424868296886583316'
	},
	admin_roles: ['admin', 'owner'], // due to lazy code, these MUST be the DISCORD role names (you'd think it'd get the Discord ID from the Minecraft rank name above but no)
	staff_ranks: ['helper', 'moderator', 'admin', 'owner'],
	special_ranks: {
		'staff': '424867647381831690',
		'muted': '587112191950585856',
		'status_subscriber': '701904205144653886',
		'announcements': '730811314796101632',
		'polls': '734428253552640001'
	},
	code_expire_interval: 60, // how often to check for expired sync tokens, in seconds

	// Links/websites
	links: [{
		name: 'Home',
		url: 'https://www.left4craft.com',
		pretty: 'www.left4craft.com'
	},
	{
		name: 'Discord Server',
		url: 'https://discord.left4craft.com',
		pretty: 'discord.left4craft.com'
	},
	{
		name: 'Shop',
		url: 'https://www.left4craft.com/shop',
		pretty: 'www.left4craft.com/shop'
	},
	{
		name: 'Punishments',
		url: 'https://www.left4craft.com/punishments',
		pretty: 'www.left4craft.com/punishments'
	},
	{
		name: 'Status',
		url: 'https://status.left4craft.com',
		pretty: 'status.left4craft.com'
	}
	],

	yourls: {
		name: 'left4.cf',
		api: 'https://left4.cf/yourls-api.php', // WITHOUT trailing /
		max_length: 50 // URLs sent through minecraft.chat longer than this will be shortened
	}
};
