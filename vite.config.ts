import { resolve } from 'path';
import {pageRoutes,pageRedirects} from './server/routes.ts';
import type {IncomingMessage,ServerResponse} from 'node:http';
function cleanRoutes(req:IncomingMessage,res:ServerResponse,next:()=>void){const url=new URL(req.url??'/', 'http://localhost');const redirect=pageRedirects[url.pathname];if(redirect){res.writeHead(308,{Location:redirect+url.search});res.end();return;}if(pageRoutes[url.pathname])req.url='/'+pageRoutes[url.pathname]+url.search;next();}
import { defineConfig, loadEnv } from 'vite';
import { handleAiRequest } from './server/ai.ts';
import { handleGenerationRequest } from './server/generation.ts';

export default defineConfig(({mode}) => {
 const env=loadEnv(mode,process.cwd(),'');
 for (const key of ['NVIDIA_API_KEY','AI_FALLBACK_ENABLED','AI_PATCH_MODE','AI_PER_IP_PER_MINUTE','AI_DAILY_CAP','UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN']) if(process.env[key]===undefined && env[key]) process.env[key]=env[key];
 return {
  define: {
    'import.meta.env.AI_PATCH_MODE': JSON.stringify(env.AI_PATCH_MODE ?? process.env.AI_PATCH_MODE ?? ''),
    'import.meta.env.AI_PATCH_LOGGING': JSON.stringify(env.AI_PATCH_LOGGING ?? process.env.AI_PATCH_LOGGING ?? ''),
  },
  plugins: [{
    name: 'mopple-ai-service',
    transformIndexHtml: { order: 'post', handler(html, context) {
      if(!env.VITE_SITE_URL)return html;
      const origin=new URL(env.VITE_SITE_URL).origin;
      return html.replace(/(<meta property="og:image" content=")([^" ]+)(")/, (_match,start,path,end)=>start+new URL(path,origin).href+end).replace('</head>',`<meta property="og:url" content="${new URL(context.path,origin).href}"></head>`);
    } },
    configureServer(server) {
      // `vite dev` serves the AI middleware locally; treat it as explicitly
      // development so hosted quota rules do not apply to local design work.
      if (!process.env.NODE_ENV) process.env.NODE_ENV = 'development';
      server.middlewares.use(cleanRoutes);
      server.middlewares.use('/api/ai/operations', (req, res) => { void handleAiRequest(req, res); });
      server.middlewares.use('/api/ai/generate', (req, res) => { void handleGenerationRequest(req, res); });
    },
    configurePreviewServer(server) {
      server.middlewares.use(cleanRoutes);
      server.middlewares.use('/api/ai/operations', (req, res) => { void handleAiRequest(req, res); });
      server.middlewares.use('/api/ai/generate', (req, res) => { void handleGenerationRequest(req, res); });
    },
  }],
  build: {
    rollupOptions: {
      input: {
        share: resolve(import.meta.dirname, 'share.html'),
        homes: resolve(import.meta.dirname, 'homes.html'),
        main: resolve(import.meta.dirname, 'index.html'),
        courtyard: resolve(import.meta.dirname, 'courtyard.html'),
        advanced: resolve(import.meta.dirname, 'advanced.html'),
        editor: resolve(import.meta.dirname, 'editor.html'),
      },
    },
  },
  server: {
    host: true,
  },
  preview: {
    host: true,
  },
}; });
