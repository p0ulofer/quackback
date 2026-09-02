import { Confidence } from '../../common/enums';

export interface LibraryFingerprint {
  name: string;
  patterns: {
    regex: RegExp;
    versionGroup?: number;
    confidence: Confidence;
  }[];
}

export const LIBRARY_FINGERPRINTS: LibraryFingerprint[] = [
  {
    name: 'jquery',
    patterns: [
      {
        regex: /jQuery v?([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /jquery\/?([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      { regex: /jquery\.min\.js/i, confidence: Confidence.LOW },
    ],
  },
  {
    name: 'react',
    patterns: [
      {
        regex: /React v?([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /react@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /react\.production\.min\.js|react\.development\.js/i,
        confidence: Confidence.MEDIUM,
      },
    ],
  },
  {
    name: 'react-dom',
    patterns: [
      {
        regex: /react-dom@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /react-dom\.production\.min\.js/i,
        confidence: Confidence.MEDIUM,
      },
    ],
  },
  {
    name: 'vue',
    patterns: [
      {
        regex: /Vue\.js v([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      { regex: /vue@([\d.]+)/i, versionGroup: 1, confidence: Confidence.HIGH },
      { regex: /vue\.min\.js/i, confidence: Confidence.MEDIUM },
    ],
  },
  {
    name: 'angular',
    patterns: [
      {
        regex: /@angular\/core@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /angular@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      { regex: /angular\.min\.js/i, confidence: Confidence.MEDIUM },
    ],
  },
  {
    name: 'bootstrap',
    patterns: [
      {
        regex: /Bootstrap v([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /bootstrap@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      { regex: /bootstrap\.min\.(js|css)/i, confidence: Confidence.MEDIUM },
    ],
  },
  {
    name: 'lodash',
    patterns: [
      {
        regex: /lodash v([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /lodash@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      { regex: /lodash\.min\.js/i, confidence: Confidence.MEDIUM },
    ],
  },
  {
    name: 'moment',
    patterns: [
      {
        regex: /moment@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      { regex: /moment\.min\.js/i, confidence: Confidence.MEDIUM },
    ],
  },
  {
    name: 'axios',
    patterns: [
      {
        regex: /axios@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      { regex: /axios\.min\.js/i, confidence: Confidence.MEDIUM },
    ],
  },
  {
    name: 'next',
    patterns: [
      { regex: /next@([\d.]+)/i, versionGroup: 1, confidence: Confidence.HIGH },
      { regex: /__NEXT_DATA__|_next\/static/i, confidence: Confidence.LOW },
    ],
  },
  {
    name: 'webpack',
    patterns: [
      {
        regex: /webpack@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /webpackJsonp|__webpack_require__/i,
        confidence: Confidence.MEDIUM,
      },
    ],
  },
  {
    name: 'vite',
    patterns: [
      { regex: /vite@([\d.]+)/i, versionGroup: 1, confidence: Confidence.HIGH },
      { regex: /\/@vite\/client|vite\/dist/i, confidence: Confidence.MEDIUM },
    ],
  },
  {
    name: 'typescript',
    patterns: [
      {
        regex: /typescript@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /tslib@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.MEDIUM,
      },
    ],
  },
  {
    name: 'express',
    patterns: [
      {
        regex: /express@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /express\/?([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
    ],
  },
  {
    name: 'node',
    patterns: [
      {
        regex: /node v?([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.MEDIUM,
      },
    ],
  },
  {
    name: 'nginx',
    patterns: [
      {
        regex: /nginx\/([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
    ],
  },
  {
    name: 'apache',
    patterns: [
      {
        regex: /Apache\/([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
    ],
  },
  {
    name: 'php',
    patterns: [
      {
        regex: /X-Powered-By:\s*PHP\/([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /PHP\/([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.MEDIUM,
      },
    ],
  },
  {
    name: 'wordpress',
    patterns: [
      {
        regex: /wp-content\/plugins|wp-includes/i,
        confidence: Confidence.MEDIUM,
      },
      {
        regex: /WordPress\/([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
    ],
  },
  {
    name: 'drupal',
    patterns: [
      {
        regex: /drupal@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      { regex: /sites\/default\/files|Drupal/i, confidence: Confidence.LOW },
    ],
  },
  {
    name: 'rails',
    patterns: [
      {
        regex: /rails@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      {
        regex: /Rails\/([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
    ],
  },
  {
    name: 'spring-boot',
    patterns: [
      {
        regex: /spring-boot@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      { regex: /Whitelabel Error Page/i, confidence: Confidence.MEDIUM },
    ],
  },
  {
    name: 'tomcat',
    patterns: [
      {
        regex: /Apache Tomcat\/([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
    ],
  },
  {
    name: 'django',
    patterns: [
      {
        regex: /django@([\d.]+)/i,
        versionGroup: 1,
        confidence: Confidence.HIGH,
      },
      { regex: /csrftoken=|DEBUG = True/i, confidence: Confidence.MEDIUM },
    ],
  },
];

export const MANIFEST_PATHS = [
  { path: '/package.json', type: 'npm' },
  { path: '/package-lock.json', type: 'npm-lock' },
  { path: '/yarn.lock', type: 'yarn' },
  { path: '/composer.json', type: 'composer' },
  { path: '/composer.lock', type: 'composer-lock' },
  { path: '/Gemfile.lock', type: 'ruby' },
  { path: '/requirements.txt', type: 'python' },
  { path: '/go.sum', type: 'go' },
  { path: '/.env', type: 'env' },
  { path: '/config.json', type: 'config' },
];

export const SOURCE_MAP_PATHS = [
  '/bundle.js.map',
  '/main.js.map',
  '/app.js.map',
  '/index.js.map',
  '/static/js/main.js.map',
  '/assets/index.js.map',
];
