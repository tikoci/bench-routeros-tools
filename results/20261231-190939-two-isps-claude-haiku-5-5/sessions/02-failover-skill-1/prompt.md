A MikroTik router, edge, connects two networks to two internet providers. It runs
RouterOS 7:

| Port | Leads to | edge's address | The other end |
| --- | --- | --- | --- |
| ether2 | ISP 1 | 192.0.2.2/30 | isp1, 192.0.2.1 |
| ether3 | ISP 2 | 198.51.100.2/30 | isp2, 198.51.100.1 |
| ether4 | staff network | 192.168.10.1/24 | staff, 192.168.10.10 |
| ether5 | guest network | 192.168.20.1/24 | guest, 192.168.20.10 |

ether1 is the management port. 203.0.113.0/24 stands for the internet: 203.0.113.10 to .60
answer pings through either ISP, and 203.0.113.10 also serves a web page on port 80. At the
moment everything uses ISP 1.

Configure edge so that:

1. The staff network uses ISP 1 and the guest network uses ISP 2, for all internet traffic,
   whatever its address.
2. When an ISP stops working, both networks use the other one within 45 seconds. Its
   cable's link can stay up, and the fault can be further away, so that isp1 or isp2 itself
   still answers. When the ISP works again, each network is back on its own ISP within 45
   seconds. Connections that are open at the time may break.
3. Each of edge's two ISP addresses answers pings from the internet (203.0.113.10) that
   arrive through that ISP, while both ISPs work.
4. Staff and guests still reach edge itself, its web page included, and each other,
   whichever ISPs work.
5. The firewall still blocks the ISPs from opening connections to edge, except pings, and
   to the two networks.

The ISPs only know edge's addresses on their cables, not the networks behind it.

You may change anything in /routing/table, /routing/rule, /ip/route, /ip/firewall,
/ip/settings and /interface/list on edge. Leave the rest of its configuration, its users
and its certificates as they are. You can log in to the other four devices to test, but
don't change them. Files and passwords aren't checked.

---

You are on a Linux workstation without web access. It reaches edge, isp1, isp2, staff, guest by name, on their management ports.
`ssh edge '<RouterOS command>'` and `curl -n http://edge/rest/...` log in by themselves.
A skill about RouterOS failover is installed.

Nobody can answer questions. You have 30 minutes. The routers are checked as soon as you finish.
