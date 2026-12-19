import { getTier2Part1Tests } from "./tier2-part1.mjs";
import { getTier2Part2Tests } from "./tier2-part2.mjs";

export function getTier2Tests() {
  return [...getTier2Part1Tests(), ...getTier2Part2Tests()];
}
