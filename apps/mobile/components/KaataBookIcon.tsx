import Svg, { Path } from "react-native-svg";
import { colors } from "../lib/colors";

/** The three parts of the Kaata K, turned so the stem forms the base of an open book. */
export const bookViewBox = "440 440 1040 1040";
export const bookPath = {
  transform: "rotate(-90 960 960)",
  d: `M445 486 Q445 473 458 473 L795 471 Q806 471 807 483
           C824 748 749 934 470 1108 Q445 1121 445 1099 Z
           M771 969 C747 970 753 955 768 944
           C984 787 921 470 1138 470 L1466 470 Q1481 470 1473 483
           C1282 743 1204 928 771 969 Z
           M442 1434 C442 1226 677 992 939 992
           C1181 992 1264 1160 1473 1429 Q1486 1448 1465 1448
           C1367 1445 1234 1456 1137 1448
           C924 1431 937 1057 873 1057 C776 1057 823 1381 808 1441
           Q807 1448 800 1448 H457 Q442 1448 442 1434 Z`,
};

export function KaataBookIcon() {
  return (
    <Svg width={24} height={24} viewBox={bookViewBox} accessible={false} pointerEvents="none">
      <Path {...bookPath} fill={colors.actionPrimary} />
    </Svg>
  );
}
