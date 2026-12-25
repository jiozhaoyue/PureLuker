import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.jiozhaoyue.pureluker',
  appName: 'PureLuker',
  webDir: '../../dist/web',
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
};

export default config;
