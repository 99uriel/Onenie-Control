const base = require("./app.json").expo;

module.exports = ({ config }) => {
  const syntheticTest = process.env.ONENIE_SYNTHETIC_TEST === "1";
  return {
    ...config,
    ...base,
    plugins: [...(base.plugins ?? []), ["expo-camera", { recordAudioAndroid: false, barcodeScannerEnabled: true }]],
    name: syntheticTest ? "Onenie Control Test Sintético" : base.name,
    scheme: base.scheme,
    android: {
      ...base.android,
      package: syntheticTest ? "com.onenie.control.synthetic" : base.android.package,
    },
    extra: {
      ...config.extra,
      ...base.extra,
      onenieSyntheticTest: syntheticTest,
    },
  };
};
