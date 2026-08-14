const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
	js.configs.recommended,
	{
		files: ['**/*.js'],
		languageOptions: {
			ecmaVersion: 2024,
			sourceType: 'commonjs',
			globals: {
				...globals.node
			}
		},
		rules: {
			'indent': ['warn', 'tab'],
			'quotes': ['warn', 'single'],
			'semi': ['error', 'always'],
			'no-control-regex': 'off',
			'no-console': 'off'
		}
	},
	{
		ignores: ['node_modules/', 'logs/']
	}
];
