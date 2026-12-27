// The site's tools, shared by the top bar and the home page. href is relative to the base path;
// icon is inner SVG markup drawn with stroke="currentColor" on a 24x24 box.
export const tools = [
	{
		href: 'crop/',
		title: 'Recortar',
		text: 'Recorte fotos, GIFs e vídeos em qualquer resolução e proporção, no tamanho exato das teclas Ulanzi. Vídeo sai como GIF, com as cores originais ou já na paleta do Ulanzi.',
		icon: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
	},
	{
		href: 'ulanzi-grid/',
		title: 'Grade Ulanzi',
		text: 'Espalhe uma foto pelas teclas do Ulanzi D200 como se fosse uma imagem só, escolhendo quais teclas recebem.',
		icon: '<rect x="2" y="4" width="5" height="5" rx="1"/><rect x="9.5" y="4" width="5" height="5" rx="1"/><rect x="17" y="4" width="5" height="5" rx="1"/><rect x="2" y="15" width="5" height="5" rx="1"/><rect x="9.5" y="15" width="12.5" height="5" rx="1"/>',
	},
] as const;
