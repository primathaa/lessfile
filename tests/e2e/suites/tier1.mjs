import { getTier1Part1Tests } from "./tier1-part1.mjs";
import { getTier1Part2Tests } from "./tier1-part2.mjs";

export function getTier1Tests() {
  return [...getTier1Part1Tests(), ...getTier1Part2Tests()];
}
