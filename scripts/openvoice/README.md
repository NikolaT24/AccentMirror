# Converter export

The three browser graphs are already in `dist/engine`. Rebuilding is optional. This directory contains the required [OpenVoice source modules](https://github.com/myshell-ai/OpenVoice) and [MIT notice](LICENSE). The conversion follows the [OpenVoice V2 checkpoint](https://huggingface.co/myshell-ai/OpenVoiceV2/tree/f36e7edfe1684461a8343844af60babc2efbb727/converter). Its SHA-256 digest is checked by the loader.

In a separate Python 3.12 environment from this directory, install CPU PyTorch 2.9.1, NumPy 2.5.5 and ONNX 1.24.0, then run

```sh
curl -fL 'https://huggingface.co/myshell-ai/OpenVoiceV2/resolve/f36e7edfe1684461a8343844af60babc2efbb727/converter/checkpoint.pth' -o checkpoint.pth
python export.py
```

Copy the speaker file and both parts of each of the other two graphs from `out/` to `../../dist/engine/` and repeat the engine test. The browser bundles ONNX Runtime Web 1.22.0 from npm. Its WASM loader, WASM binary and ES module must stay together.

The exporter folds weight normalization and the zero-conditioning bias into the decoder, keeps the forward and reverse conditioned flow together and stores large initializers as signed 8-bit values with per-channel scale factors. Computation stays in floating point. The converter samples posterior noise, so regenerated audio can vary. The browser uses the neural converter only. It does not apply OpenVoice’s optional watermark. Exported simulations have descriptive filenames.

The loader joins each pair of binary parts in memory. Splitting after 10,000,000 bytes keeps each upload small and preserves the exact graph bytes.
