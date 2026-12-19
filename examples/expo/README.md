# Native market depth with Expo

This standalone TypeScript app starts on **Mock**. Its `live` pill means the simulated book is in sync, not that it is connected to an exchange. Select Binance, OKX, Coinbase or Bybit for public BTC depth. No account or keys are needed. Switch back to Mock to stop network retries if a feed is unavailable.

## Run

Use Bun 1.5.0 and Node.js 22.13+ on the 22.x line for the Expo CLI. From the repository root, build the package before installing the app:

```sh
bun install --frozen-lockfile
bun run build
cd examples/expo
bun install --frozen-lockfile
bunx expo start
```

Open the project in a client compatible with Expo SDK 58, or press `i` for the iOS Simulator or `a` for an Android emulator with the corresponding tools installed.

The app uses `"depthbook": "file:../.."` and the public exports of the local build. After changing the library, rebuild and repeat the app install. The React overrides keep the checkout's development dependencies from loading a second copy of React. After npm publication, use `"depthbook": "^0.1.0"` instead, remove the overrides and run `bun install` to update the app lockfile.

## Check the example

From this directory:

```sh
bun run typecheck
bun run test
bunx expo export --platform ios
bunx expo export --platform android
```

The offline tests check the mock lifecycle and DOM-free React entry. A Metro export builds a bundle, not a native binary. These checks do not exercise a device, emulator or live feed.

## Compatibility

[The screen](index.tsx) uses React Native 0.88.1. `useOrderBook` selects sync status and `useOrderBookLadder` supplies best-first rows for two native `FlatList` views. Both borrow the same book. The screen closes it on a market change, when the app leaves the foreground and on unmount. Only row keys and display data cross into the lists, not the web row props, components or CSS.

Kraken needs the original JSON numbers, including trailing zeros, for its checksum. [React Native 0.88.1 pins Hermes 260318099.0.5](https://github.com/facebook/react-native/blob/v0.88.1/packages/react-native/sdks/hermes-engine/version.properties). [That parser](https://github.com/facebook/hermes/blob/9a115f15785851f4ff2747ebb090ddd066fc8ad2/lib/VM/JSLib/RuntimeJSONParse.cpp#L648-L654) calls the `JSON.parse` reviver with only the key and value, without `context.source`. This example omits Kraken rather than reconstructing decimal text from rounded numbers.
