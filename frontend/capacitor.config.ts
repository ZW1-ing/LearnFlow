import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.zw1ing.learnflow",
  appName: "知序 LearnFlow",
  webDir: "dist",
  server: {
    url: "https://124.223.49.44/",
    cleartext: false,
    allowNavigation: ["124.223.49.44"],
  },
  android: {
    backgroundColor: "#10181d",
    allowMixedContent: false,
  },
};

export default config;
