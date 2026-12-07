export const WAFFO_STORE_ID = "STO_1wjL3i41w4YMkbNp1HUypG";
export const WAFFO_STORE_SLUG = "advent-with-friends-phb0lsll";
export type WaffoMode = "test" | "prod";

type WaffoProduct = {
  name: string;
  amount: number;
  kind: "snowflakes" | "door" | "gold";
  test: string;
  prod: string;
  units?: number;
  wraps?: readonly string[];
};

export const waffoProducts = {
  sf20: {
    name: "20 Snowflakes", amount: 499, kind: "snowflakes", units: 20,
    test: "PROD_0XzojITbmZb5AnMdX8WpFH", prod: "PROD_2xUuSryJW2gSndftF23rkJ",
  },
  sf45: {
    name: "45 Snowflakes", amount: 999, kind: "snowflakes", units: 45,
    test: "PROD_1zU3MS2uTLVrgAeKlvxa1u", prod: "PROD_0MlpYz7tw4UPsOMkeAxigb",
  },
  sf100: {
    name: "100 Snowflakes", amount: 1999, kind: "snowflakes", units: 100,
    test: "PROD_7jQOHyTHdn52EYKcI4BCtQ", prod: "PROD_2NOahVOIkRNJvNqqMnvVqt",
  },
  wp1g: {
    name: "Gold Foil Door", amount: 299, kind: "door", wraps: ["gold"],
    test: "PROD_01wHhl34jtMM3TmHC4yDhr", prod: "PROD_4r5C1eIN1J34yq6Ol538F5",
  },
  wp1f: {
    name: "Frosted Door", amount: 499, kind: "door", wraps: ["frost"],
    test: "PROD_6JLgbM2DGAyvmQmiqtvaDo", prod: "PROD_6pglNhXNN2cTFH0srIB6YF",
  },
  wp1a: {
    name: "Northern Lights Door", amount: 999, kind: "door", wraps: ["aurora"],
    test: "PROD_2I4lnQQcrqxdcoL2NYFJos", prod: "PROD_0MbBuEKCXVb0taIZZLfXwa",
  },
  wp2a: {
    name: "Deluxe Door", amount: 1999, kind: "door",
    wraps: ["globe", "ginger", "crown", "deer", "cocoa", "wreath"],
    test: "PROD_0O3iLEr2XHRlJnwAIUktjh", prod: "PROD_6nN6bDAXCLZRgC6jeEe64S",
  },
  g799: {
    name: "Golden Calendar", amount: 799, kind: "gold",
    test: "PROD_2TYCnKZgqYMSK1b5fGBRG7", prod: "PROD_61XwhuqtwxZEvLRX5E9QfF",
  },
} satisfies Record<string, WaffoProduct>;

export function resolveWaffoProduct(sku: string): WaffoProduct | undefined {
  return Object.hasOwn(waffoProducts, sku) ? waffoProducts[sku as keyof typeof waffoProducts] : undefined;
}

export function usdDisplay(amount: number): string {
  return (amount / 100).toFixed(2);
}
