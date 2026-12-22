// The `lint/browser` entry holds this lexicon's checks with no Node import, and over the
// fixtures below a page's `auditFolder` gives the report `chant audit` gives.
import { describeLexiconAudit, fixtureFiles } from "../../../../test/audit-browser-harness";

const APP = `apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: gone
  namespace: argocd
spec:
  project: default
  source:
    repoURL: https://example.com/acme/estate.git
    path: no/such/dir
  destination:
    server: https://kubernetes.default.svc
    namespace: web
`;

/** A field the CRD does not have, and one of the wrong type: WK8501 and WK8502 read the packaged CRD schemas. */
const CERTIFICATE = `apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: web
spec:
  secretName: 3
  secretNam: web
  issuerRef:
    name: ca
`;

/** A top-level key the kind does not declare: WK8506 reads the packaged list. */
const POD = `apiVersion: v1
kind: Pod
metadata:
  name: web
spc: {}
`;

describeLexiconAudit({
  lexicon: "k8s",
  files: () => ({
    ...fixtureFiles("lexicons/k8s/src/testdata", "testdata"),
    ...fixtureFiles("packages/core/src/cli/commands/__fixtures__/audit-k8s", "plain"),
    "argo/app.yaml": APP,
    "crds/certificate.yaml": CERTIFICATE,
    "crds/pod.yaml": POD,
  }),
  finds: ["ARGO005", "WK8501", "WK8502", "WK8506"],
});
