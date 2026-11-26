import { readFileSync } from "node:fs";
import greet from "./lib/greet.cjs";
import data from "./data.json" with { type: "json" };
import dep from "dep";
import scoped from "@scope/pkg";

const { later } = await import("./later.mjs");
console.log(greet(data.name), dep, scoped, later(), typeof readFileSync);
