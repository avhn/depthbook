import { useOrderBook, useOrderBookLadder, type LadderRow } from "depthbook/react";
import { registerRootComponent } from "expo";
import { useEffect, useMemo, useState } from "react";
import { AppState, FlatList, Pressable, StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { markets } from "./markets";

const projection = { levels: 20 };
const colors = { bid: "#62e4b7", ask: "#ff929c" };

function renderLevel({ item }: { item: LadderRow }) {
  const color = colors[item.side];
  return (
    <View
      accessible
      accessibilityLabel={`${item.side} ${item.displayPrice}, size ${item.displaySize}, total ${item.displayTotal}`}
      style={styles.row}
    >
      <View style={[styles.bar, { backgroundColor: color, width: `${100 * item.fraction}%` }]} />
      <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.cell, { color }]}>
        {item.displayPrice}
      </Text>
      <Text adjustsFontSizeToFit numberOfLines={1} style={styles.cell}>
        {item.displaySize}
      </Text>
      <Text adjustsFontSizeToFit numberOfLines={1} style={styles.cell}>
        {item.displayTotal}
      </Text>
    </View>
  );
}

function Side({ title, rows }: { title: string; rows: readonly LadderRow[] }) {
  return (
    <View style={styles.side}>
      <View style={styles.row}>
        <Text style={styles.heading}>{title}</Text>
        <Text style={styles.heading}>Size</Text>
        <Text style={styles.heading}>Total</Text>
      </View>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={renderLevel}
        ListEmptyComponent={<Text style={styles.muted}>Waiting for depth</Text>}
      />
    </View>
  );
}

function App() {
  const [market, setMarket] = useState(markets[0]);
  const book = useMemo(() => market.create(), [market]);
  useEffect(() => {
    // Both hooks borrow this book. Only the foreground screen owns a connection.
    function sync(state: string | null | undefined) {
      if (state === "active") book.start();
      else book.close();
    }
    const listener = AppState.addEventListener("change", sync);
    sync(AppState.currentState);
    return () => {
      listener.remove();
      book.close();
    };
  }, [book]);
  const status = useOrderBook(book, projection, (_, snapshot) => snapshot.status);
  const { view, bids, asks } = useOrderBookLadder(book, projection);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        <View style={styles.summary}>
          <Text style={styles.title}>{market.symbol === "MOCK" ? "Simulated" : market.symbol}</Text>
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.pill, status.state === "live" && styles.live]}
          >
            {status.state}
            {"error" in status && `: ${status.error.code}`}
          </Text>
        </View>
        <View style={styles.switcher}>
          {markets.map((option) => (
            <Pressable
              key={option.name}
              accessibilityRole="button"
              accessibilityState={{ selected: option === market }}
              onPress={() => setMarket(option)}
              style={[styles.button, option === market && styles.selected]}
            >
              <Text style={styles.label}>{option.name}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.summary}>
          <Text style={styles.label}>Mid {view.mid?.toFixed(3) ?? "-"}</Text>
          <Text style={styles.label}>Spread {view.spread?.toFixed(2) ?? "-"}</Text>
        </View>
        <Side title="Bid price" rows={bids} />
        <Side title="Ask price" rows={asks} />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#0e1520", padding: 14, gap: 12 },
  summary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
  },
  title: { fontSize: 22, fontWeight: "700", color: "#f5f9ff" },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 16,
    color: "#ffda89",
    backgroundColor: "#3d3120",
  },
  live: { color: colors.bid, backgroundColor: "#13382f" },
  switcher: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  button: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 9,
    borderRadius: 8,
    backgroundColor: "#233145",
  },
  selected: { backgroundColor: "#285bb5" },
  label: { color: "#f5f9ff", fontWeight: "600", fontVariant: ["tabular-nums"] },
  side: { flex: 1, backgroundColor: "#151f2e", borderRadius: 10, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", minHeight: 30, paddingHorizontal: 8, gap: 6 },
  bar: { position: "absolute", right: 0, top: 1, bottom: 1, opacity: 0.12 },
  cell: { flex: 1, textAlign: "right", color: "#f5f9ff", fontVariant: ["tabular-nums"] },
  heading: { flex: 1, textAlign: "right", color: "#a9bdd6", fontSize: 12 },
  muted: { color: "#a9bdd6", padding: 16, textAlign: "center" },
});

registerRootComponent(App);
