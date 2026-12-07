// SPIKE: do not merge into packages/
// bun discovery/udp.ts <listen|send> <mc|bc|bcsub|mdns> [port]   (bundleable with --compile)
//  mc: multicast 239.255.77.77 (admin-scoped) ; bc: 255.255.255.255 ; bcsub: subnet broadcast ; mdns: 5353 + 224.0.0.251
import { networkInterfaces } from "node:os";

const [role, mode, portArg] = process.argv.slice(2);
const MC = "239.255.77.77";
const port = Number(portArg ?? (mode === "mdns" ? 5353 : 45678));
const ifc = Object.values(networkInterfaces()).flat().find((i) => i?.family === "IPv4" && !i.internal);
const ip = process.env.IFACE ?? ifc?.address ?? "127.0.0.1";
const bcsub = ip !== "127.0.0.1" ? ip.split(".").slice(0, 3).concat("255").join(".") : "127.255.255.255";
const seen = new Set<string>();

async function main() {
  if (role === "listen") {
    const sock = await Bun.udpSocket({
      port,
      hostname: "0.0.0.0",
      // @ts-expect-error reusePort is accepted by Bun at runtime; not in the types we have
      reusePort: true,
      socket: {
        data(_s, buf, p, addr) {
          const k = `${addr}:${p} ${buf.length}B`;
          if (mode === "mdns") seen.add(`${addr} ${buf.length}B`);
          else console.log(`RX ${k}: ${buf.toString().slice(0, 60)}`);
        },
      },
    });
    if (mode === "mc" || mode === "mdns") sock.addMembership(mode === "mc" ? MC : "224.0.0.251", ip);
    console.log(`LISTENING mode=${mode} port=${sock.port} iface=${ip}`);
    if (mode === "mdns") setInterval(() => console.log(`mdns seen=${seen.size} ${[...seen].slice(0, 3).join(" | ")}`), 3000);
    return;
  }
  const sock = await Bun.udpSocket({ hostname: "0.0.0.0" });
  sock.setBroadcast(true);
  sock.setMulticastTTL(1);
  sock.setMulticastInterface(ip);
  const dest = mode === "mc" ? MC : mode === "bc" ? "255.255.255.255" : bcsub;
  for (let i = 0; i < 5; i++) {
    const ok = sock.send(`nguirim-hello-${i} from ${ip}`, port, dest);
    console.log(`TX ${dest}:${port} ok=${ok}`);
    await Bun.sleep(300);
  }
  process.exit(0);
}
void main();
