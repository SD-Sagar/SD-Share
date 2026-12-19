'use client';

import { useId } from 'react';
import { motion } from 'framer-motion';

const STREAM_PATH = 'M 44 18 L 26 18 C 21 18 19 22 21 26 L 43 38 C 45 42 43 46 38 46 L 20 46';

export function BrandLogo({ size = 'lg', showTagline = false }) {
  const uid = useId().replace(/:/g, '');
  const isLarge = size === 'lg';

  const bgId = `sd-bg-${uid}`;
  const borderId = `sd-border-${uid}`;
  const streamId = `sd-stream-${uid}`;
  const pulseId = `sd-pulse-${uid}`;
  const glowId = `sd-glow-${uid}`;

  return (
    <div className="inline-flex flex-col items-center">
      <div className={`flex items-center ${isLarge ? 'gap-4 sm:gap-5' : 'gap-2.5'}`}>
        {/* Bespoke P2P S-Stream Emblem */}
        <motion.div
          className={`relative shrink-0 ${
            isLarge ? 'w-16 h-16 sm:w-20 sm:h-20' : 'w-8 h-8'
          }`}
          whileHover={isLarge ? { scale: 1.05, rotate: -1 } : { scale: 1.05 }}
          whileTap={{ scale: 0.96 }}
        >
          {isLarge && (
            <motion.div
              className="absolute -inset-2 rounded-3xl bg-gradient-to-tr from-cyan-500/25 via-indigo-500/25 to-fuchsia-500/25 blur-xl -z-10"
              animate={{ opacity: [0.55, 0.95, 0.55], scale: [0.96, 1.04, 0.96] }}
              transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
            />
          )}

          <svg
            viewBox="0 0 64 64"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className="w-full h-full drop-shadow-[0_10px_24px_rgba(99,102,241,0.3)]"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={bgId} x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#18181b" />
                <stop offset="100%" stopColor="#09090b" />
              </linearGradient>
              <linearGradient id={borderId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.85" />
                <stop offset="50%" stopColor="#6366f1" stopOpacity="0.85" />
                <stop offset="100%" stopColor="#e879f9" stopOpacity="0.85" />
              </linearGradient>
              <linearGradient id={streamId} x1="18" y1="46" x2="46" y2="18" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#22d3ee" />
                <stop offset="50%" stopColor="#818cf8" />
                <stop offset="100%" stopColor="#e879f9" />
              </linearGradient>
              <linearGradient id={pulseId} x1="18" y1="46" x2="46" y2="18" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
                <stop offset="100%" stopColor="#a5f3fc" stopOpacity="0.95" />
              </linearGradient>
              <filter id={glowId} x="-25%" y="-25%" width="150%" height="150%">
                <feGaussianBlur stdDeviation="2.2" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Obsidian Glass Tile */}
            <rect
              x="2"
              y="2"
              width="60"
              height="60"
              rx="16"
              fill={`url(#${bgId})`}
              stroke={`url(#${borderId})`}
              strokeWidth={isLarge ? 1.75 : 2.2}
            />

            {/* Subtle Top Glass Sheen */}
            <path
              d="M 10 4 L 54 4 C 58 4 60 6 60 10 L 60 18 C 42 12 22 12 4 18 L 4 10 C 4 6 6 4 10 4 Z"
              fill="#ffffff"
              fillOpacity="0.04"
            />

            {/* P2P Mesh Orbit Ring */}
            <circle
              cx="32"
              cy="32"
              r="20"
              stroke="#818cf8"
              strokeOpacity="0.18"
              strokeWidth="1.25"
              strokeDasharray="3 4"
            />

            {/* Base P2P S-Conduit */}
            <path
              d={STREAM_PATH}
              stroke={`url(#${streamId})`}
              strokeWidth="5.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              filter={isLarge ? `url(#${glowId})` : undefined}
            />

            {/* Animated Live Data Packet Pulse */}
            {isLarge && (
              <motion.path
                d={STREAM_PATH}
                stroke={`url(#${pulseId})`}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray="12 76"
                animate={{ strokeDashoffset: [88, 0] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: 'linear' }}
              />
            )}

            {/* Peer Nodes */}
            <circle cx="20" cy="46" r="4.6" fill="#09090b" stroke="#22d3ee" strokeWidth="2.6" />
            <circle cx="20" cy="46" r="1.8" fill="#67e8f9" />

            <circle cx="44" cy="18" r="4.6" fill="#09090b" stroke="#e879f9" strokeWidth="2.6" />
            <circle cx="44" cy="18" r="1.8" fill="#f5d0fe" />
          </svg>
        </motion.div>

        {/* Wordmark */}
        {isLarge ? (
          <h1 className="flex items-center text-4xl sm:text-6xl lg:text-7xl font-black italic -skew-x-6 tracking-tight uppercase select-none leading-none">
            <span className="text-transparent bg-clip-text bg-gradient-to-br from-cyan-300 via-indigo-400 to-fuchsia-400 drop-shadow-[0_0_24px_rgba(129,140,248,0.35)] pr-1">
              SD
            </span>
            <span
              className="mx-2 sm:mx-3.5 inline-block w-2.5 sm:w-4 h-1 sm:h-1.5 rounded-full bg-gradient-to-r from-cyan-400 via-indigo-400 to-fuchsia-400 shadow-[0_0_12px_rgba(34,211,238,0.65)]"
              aria-hidden="true"
            />
            <span className="inline-flex items-center relative leading-none">
              <motion.svg
                viewBox="0 0 24 24"
                fill="currentColor"
                xmlns="http://www.w3.org/2000/svg"
                className="h-[1.05em] w-auto text-cyan-400 mr-[-0.12em] skew-x-6 z-10"
                aria-label="S"
                animate={{
                  scale: [0.97, 1.06, 0.97],
                  opacity: [0.85, 1, 0.85],
                  filter: [
                    'drop-shadow(0 0 10px rgba(34,211,238,0.55))',
                    'drop-shadow(0 0 22px rgba(34,211,238,0.95))',
                    'drop-shadow(0 0 10px rgba(34,211,238,0.55))',
                  ],
                }}
                transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
              >
                <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
              </motion.svg>
              <motion.span
                className="text-[0.86em] text-transparent bg-clip-text bg-gradient-to-r from-zinc-400 via-white to-zinc-400 tracking-wide pr-2"
                animate={{ backgroundPosition: ['200% 0', '-200% 0'] }}
                transition={{ duration: 3.5, repeat: Infinity, ease: 'linear' }}
                style={{ backgroundSize: '200% 100%' }}
              >
                HARE
              </motion.span>
            </span>
          </h1>
        ) : (
          <span className="flex items-center text-base sm:text-lg font-extrabold italic -skew-x-6 tracking-tight uppercase select-none leading-none">
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-indigo-400 to-fuchsia-400 pr-0.5">
              SD
            </span>
            <span className="mx-1 text-zinc-500 font-semibold">-</span>
            <span className="inline-flex items-center">
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                xmlns="http://www.w3.org/2000/svg"
                className="h-[1.05em] w-auto text-cyan-400 drop-shadow-[0_0_8px_rgba(34,211,238,0.6)] mr-[-0.1em] skew-x-6"
                aria-label="S"
              >
                <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
              </svg>
              <span className="text-[0.88em] text-zinc-100 pr-1">HARE</span>
            </span>
          </span>
        )}
      </div>

      {showTagline && isLarge && (
        <div className="mt-4 inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-zinc-900/70 border border-zinc-800/90 text-[11px] sm:text-xs font-medium tracking-[0.18em] uppercase text-zinc-300 shadow-inner">
          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
          Direct P2P • Zero Footprint
        </div>
      )}
    </div>
  );
}
