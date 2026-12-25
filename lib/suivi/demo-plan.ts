// Géométrie du site pour le mode démo : positions relevées, sans aucune donnée
// de locataire. « bâtiment|numéro|niveau|x|y|largeur|profondeur », en cm.
import type { UnitFloor } from "@/types/database";

const RELEVE =
  "Bât I|1|rez_de_chaussee|5817.00|761.00|196|391;Bât I|10|rez_de_chaussee|4729.00|121.00|243|481;Bât I|11|rez_de_chaussee|4998.00|126.00|243|476;" +
  "Bât I|12|rez_de_chaussee|5263.00|126.00|174|476;Bât I|14|rez_de_chaussee|5458.00|126.00|180|476;Bât I|15|rez_de_chaussee|5659.00|132.00|248|470;" +
  "Bât I|2A|rez_de_chaussee|5622.00|1162.00|391|174;Bât I|2B|rez_de_chaussee|5220.00|1051.00|380|285;Bât I|2C|rez_de_chaussee|5220.00|745.00|380|296;" +
  "Bât I|4|rez_de_chaussee|4961.00|745.00|238|592;Bât I|5|rez_de_chaussee|4702.00|745.00|238|592;Bât I|6|rez_de_chaussee|4444.00|745.00|238|592;" +
  "Bât I|7|rez_de_chaussee|4179.00|739.00|238|597;Bât I|8|rez_de_chaussee|4190.00|120.00|250|460;Bât I|9|rez_de_chaussee|4465.00|121.00|243|481;" +
  "Bât I|Atelier|rez_de_chaussee|5915.00|132.00|250|470;Bât I|Vestibule|rez_de_chaussee|6138.00|960.00|78|385;Bât II|1|rez_de_chaussee|2927.00|111.00|233|449;" +
  "Bât II|2|rez_de_chaussee|3186.00|111.00|222|449;Bât II|3|rez_de_chaussee|3429.00|111.00|365|449;Bât II|4|rez_de_chaussee|3815.00|116.00|359|444;" +
  "Bât II|5|rez_de_chaussee|3915.00|739.00|243|592;Bât II|6|rez_de_chaussee|3640.00|734.00|248|597;Bât II|7|rez_de_chaussee|3313.00|729.00|306|602;" +
  "Bât II|8|rez_de_chaussee|2990.00|729.00|301|602;Bât II|9|rez_de_chaussee|2652.00|729.00|317|602;Bât III|1|rez_de_chaussee|1935.00|731.00|227|602;" +
  "Bât III|10|rez_de_chaussee|2319.00|105.00|370|454;Bât III|11|rez_de_chaussee|2370.00|730.00|250|390;Bât III|2|rez_de_chaussee|1764.00|734.00|159|597;" +
  "Bât III|22|rez_de_chaussee|2335.00|1130.00|291|201;Bât III|3|rez_de_chaussee|1622.00|734.00|122|597;Bât III|4|rez_de_chaussee|1432.00|729.00|169|602;" +
  "Bât III|8|rez_de_chaussee|1669.00|100.00|370|460;Bât III|9|rez_de_chaussee|2060.00|100.00|238|460;Bât IV|1|rez_de_chaussee|1162.00|729.00|248|602;" +
  "Bât IV|2|rez_de_chaussee|887.00|729.00|254|608;Bât IV|3|rez_de_chaussee|544.00|729.00|322|608;Bât IV|4A|rez_de_chaussee|380.00|730.00|170|150;" +
  "Bât IV|4B|rez_de_chaussee|270.00|1050.00|250|280;Bât IV|4C|rez_de_chaussee|100.00|729.00|143|608;Bât IV|4D|rez_de_chaussee|100.00|100.00|248|465;" +
  "Bât IV|5|rez_de_chaussee|380.00|100.00|248|465;Bât IV|6|rez_de_chaussee|650.00|100.00|375|465;Bât IV|7|rez_de_chaussee|1046.00|100.00|370|465;" +
  "Étage|1|premier_etage|100.00|100.00|248|655;Étage|10|premier_etage|1050.00|950.00|270|240;Étage|10bis|premier_etage|-200.00|950.00|280|710;" +
  "Étage|11|premier_etage|787.00|952.00|259|243;Étage|12|premier_etage|618.00|951.00|169|708;Étage|13|premier_etage|343.00|951.00|254|708;" +
  "Étage|2|premier_etage|369.00|100.00|275|655;Étage|3|premier_etage|665.00|454.00|243|301;Étage|3bis|premier_etage|665.00|100.00|248|343;" +
  "Étage|4|premier_etage|1125.00|100.00|243|243;Étage|5|premier_etage|1125.00|359.00|243|196;Étage|6|premier_etage|1125.00|565.00|243|201;" +
  "Étage|7|premier_etage|1389.00|100.00|365|666;Étage|8|premier_etage|1754.00|470.00|248|497;Étage|9|premier_etage|100.00|951.00|222|708;" +
  "Étage|9A|premier_etage|1585.00|977.00|417|222;Étage|9B|premier_etage|1585.00|1210.00|423|217;Étage|9C|premier_etage|1331.00|1437.00|671|222;" +
  "Étage|9D|premier_etage|1062.00|1204.00|254|454;RDJ|1|sous_sol|1157.00|438.00|359|301;RDJ|2|sous_sol|1083.00|195.00|291|233;" +
  "RDJ|3|sous_sol|770.00|194.00|296|233;RDJ|4|sous_sol|776.00|438.00|354|301;RDJ|5|sous_sol|364.00|190.00|243|391;" +
  "RDJ|6|sous_sol|100.00|100.00|248|481";

export type PositionDemo = {
  floor: UnitFloor; x: number; y: number; largeur: number; profondeur: number;
};

export const POSITIONS_DEMO = new Map<string, PositionDemo>(
  RELEVE.split(";").map((l) => {
    const [batiment, numero, floor, x, y, largeur, profondeur] = l.split("|");
    return [
      `${batiment}|${numero}`,
      { floor: floor as UnitFloor, x: +x, y: +y, largeur: +largeur, profondeur: +profondeur },
    ];
  })
);
