import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    const isProduction = mode === 'production';
    
    const csp = isProduction
      ? [
          "default-src 'self'",
          "script-src 'self' https://*.clerk.accounts.dev https://*.clerk.com https://clerk.services https://challenges.cloudflare.com https://apis.google.com https://accounts.google.com",
          "style-src 'self' 'unsafe-inline'",
          "connect-src 'self' https://*.clerk.accounts.dev https://*.clerk.com https://clerk.services https://challenges.cloudflare.com https://*.supabase.co wss://*.supabase.co https://accounts.google.com https://oauth2.googleapis.com https://www.googleapis.com",
          "frame-src 'self' https://*.clerk.accounts.dev https://*.clerk.com https://challenges.cloudflare.com https://accounts.google.com https://oauth2.googleapis.com",
          "img-src 'self' data: blob: https://img.clerk.com https://*.clerk.accounts.dev https://*.clerk.com https://*.supabase.co https://lh3.googleusercontent.com https://api.dicebear.com",
          "worker-src 'self' blob: https://*.clerk.accounts.dev https://*.clerk.com",
          "font-src 'self'",
          "object-src 'none'",
          "frame-ancestors 'none'",
          "upgrade-insecure-requests"
        ].join('; ')
      : [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://*.clerk.accounts.dev https://*.clerk.com https://clerk.services https://challenges.cloudflare.com https://apis.google.com https://accounts.google.com",
          "style-src 'self' 'unsafe-inline'",
          "connect-src 'self' ws://localhost:* http://localhost:* https://*.clerk.accounts.dev https://*.clerk.com https://clerk.services https://challenges.cloudflare.com https://*.supabase.co wss://*.supabase.co https://accounts.google.com https://oauth2.googleapis.com https://www.googleapis.com",
          "frame-src 'self' https://*.clerk.accounts.dev https://*.clerk.com https://challenges.cloudflare.com https://accounts.google.com https://oauth2.googleapis.com",
          "img-src 'self' data: blob: https://img.clerk.com https://*.clerk.accounts.dev https://*.clerk.com https://*.supabase.co https://lh3.googleusercontent.com https://api.dicebear.com",
          "worker-src 'self' blob: https://*.clerk.accounts.dev https://*.clerk.com",
          "font-src 'self'",
          "object-src 'none'",
          "frame-ancestors 'none'"
        ].join('; ');

    return {
      server: {
        port: 5173,
        host: '0.0.0.0',
        headers: {
          'Content-Security-Policy': csp
        },
        proxy: {
          // Proxy API requests to backend
          '/api': {
            target: 'http://localhost:3000',
            changeOrigin: true,
            secure: false,
            configure: (proxy) => {
              proxy.on('proxyReq', (proxyReq, req) => {
                if (req.headers.authorization) {
                  proxyReq.setHeader('Authorization', req.headers.authorization);
                }
              });
            },
          },
        },
      },
      plugins: [react()],
      define: {
        'process.env.API_KEY': JSON.stringify(env.API_KEY),
        'process.env.GEMINI_API_KEYS': JSON.stringify(env.GEMINI_API_KEYS),
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, './src'),
          './txml': path.resolve(__dirname, 'node_modules/pptx2html/src/tXml.js'),
          'react': path.resolve(__dirname, './node_modules/react'),
          'react-dom': path.resolve(__dirname, './node_modules/react-dom'),
        }
      },
      optimizeDeps: {
        esbuildOptions: {
          plugins: [
            {
              name: 'fix-pptx2html-case-sensitivity',
              setup(build) {
                build.onResolve({ filter: /^\.\/txml$/ }, args => {
                  if (args.importer.includes('pptx2html')) {
                    return { path: path.resolve(__dirname, 'node_modules/pptx2html/src/tXml.js') }
                  }
                })
              }
            }
          ]
        }
      }
    };
});
