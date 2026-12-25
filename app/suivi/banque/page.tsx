import { EcranBanque } from "@/components/suivi/ecran-banque";
import { periodeCourante } from "@/lib/suivi/period";
import {
  contratsPayables,
  estModeDemo,
  etatBanque,
  listeDepenses,
  operationsATraiter,
} from "@/lib/suivi/repository";

export const dynamic = "force-dynamic";

export default async function BanquePage() {
  const [etat, operations, depenses, contrats] = await Promise.all([
    etatBanque(),
    operationsATraiter(),
    listeDepenses(),
    contratsPayables(),
  ]);

  return (
    <EcranBanque
      etat={etat}
      operations={operations}
      depenses={depenses}
      contrats={contrats}
      periode={periodeCourante()}
      modifiable={!estModeDemo()}
    />
  );
}
