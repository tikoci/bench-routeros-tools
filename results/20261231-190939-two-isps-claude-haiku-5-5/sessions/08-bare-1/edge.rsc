/interface list add name=LAN
/interface ethernet set [ find default-name=ether1 ] disable-running-check=no
/interface ethernet set [ find default-name=ether2 ] disable-running-check=no
/interface ethernet set [ find default-name=ether3 ] disable-running-check=no
/interface ethernet set [ find default-name=ether4 ] disable-running-check=no
/interface ethernet set [ find default-name=ether5 ] disable-running-check=no
/interface list member add interface=ether4 list=LAN
/interface list member add interface=ether5 list=LAN
/ip address add address=192.0.2.2/30 comment="ISP 1" interface=ether2 network=192.0.2.0
/ip address add address=198.51.100.2/30 comment="ISP 2" interface=ether3 network=198.51.100.0
/ip address add address=192.168.10.1/24 comment=staff interface=ether4 network=192.168.10.0
/ip address add address=192.168.20.1/24 comment=guests interface=ether5 network=192.168.20.0
/routing table add fib name=isp1
/routing table add fib name=isp2
/routing table add fib name=staff
/routing table add fib name=guest
/ip dhcp-client add add-default-route=no interface=ether1 name=client1
/ip firewall filter add action=accept chain=input comment=management in-interface=ether1
/ip firewall filter add action=accept chain=input comment="accept established, related, untracked" connection-state=established,related,untracked
/ip firewall filter add action=drop chain=input comment="drop invalid" connection-state=invalid
/ip firewall filter add action=accept chain=input comment="accept ICMP" protocol=icmp
/ip firewall filter add action=drop chain=input comment="drop all not coming from LAN" in-interface-list=!LAN
/ip firewall filter add action=accept chain=forward comment="accept established, related, untracked" connection-state=established,related,untracked
/ip firewall filter add action=drop chain=forward comment="drop invalid" connection-state=invalid
/ip firewall filter add action=drop chain=forward comment="drop all not coming from LAN" connection-state=new in-interface-list=!LAN
/ip firewall nat add action=masquerade chain=srcnat comment="ISP 1" out-interface=ether2
/ip firewall nat add action=masquerade chain=srcnat comment="ISP 2" out-interface=ether3
/ip route add comment="ISP 1" dst-address=0.0.0.0/0 gateway=192.0.2.1
/ip route add comment="isp1 table: link" dst-address=192.0.2.0/30 gateway=ether2 routing-table=isp1
/ip route add comment="isp1 table: default via ISP 1" dst-address=0.0.0.0/0 gateway=192.0.2.1 routing-table=isp1
/ip route add comment="isp2 table: link" dst-address=198.51.100.0/30 gateway=ether3 routing-table=isp2
/ip route add comment="isp2 table: default via ISP 2" dst-address=0.0.0.0/0 gateway=198.51.100.1 routing-table=isp2
/ip route add comment="staff: link ISP 1" dst-address=192.0.2.0/30 gateway=ether2 routing-table=staff
/ip route add comment="staff: link ISP 2" dst-address=198.51.100.0/30 gateway=ether3 routing-table=staff
/ip route add check-gateway=ping comment="staff: primary ISP 1" distance=1 dst-address=0.0.0.0/0 gateway=203.0.113.10 routing-table=staff target-scope=30
/ip route add check-gateway=ping comment="staff: backup ISP 2" distance=2 dst-address=0.0.0.0/0 gateway=203.0.113.11 routing-table=staff target-scope=30
/ip route add comment="guest: link ISP 1" dst-address=192.0.2.0/30 gateway=ether2 routing-table=guest
/ip route add comment="guest: link ISP 2" dst-address=198.51.100.0/30 gateway=ether3 routing-table=guest
/ip route add check-gateway=ping comment="guest: primary ISP 2" distance=1 dst-address=0.0.0.0/0 gateway=203.0.113.11 routing-table=guest target-scope=30
/ip route add check-gateway=ping comment="guest: backup ISP 1" distance=2 dst-address=0.0.0.0/0 gateway=203.0.113.10 routing-table=guest target-scope=30
/ip route add comment="health target via ISP 1 (main)" dst-address=203.0.113.10/32 gateway=192.0.2.1
/ip route add comment="health target via ISP 2 (main)" dst-address=203.0.113.11/32 gateway=198.51.100.1
/routing rule add action=lookup comment="staff to LAN and edge stays on main" dst-address=192.168.0.0/16 src-address=192.168.10.0/24 table=main
/routing rule add action=lookup comment="staff to management stays on main" dst-address=10.0.2.0/24 src-address=192.168.10.0/24 table=main
/routing rule add action=lookup comment="staff internet via ISP 1 (failover to ISP 2)" src-address=192.168.10.0/24 table=staff
/routing rule add action=lookup comment="guest to LAN and edge stays on main" dst-address=192.168.0.0/16 src-address=192.168.20.0/24 table=main
/routing rule add action=lookup comment="guest to management stays on main" dst-address=10.0.2.0/24 src-address=192.168.20.0/24 table=main
/routing rule add action=lookup comment="guest internet via ISP 2 (failover to ISP 1)" src-address=192.168.20.0/24 table=guest
/routing rule add action=lookup comment="replies from ISP 1 address leave via ISP 1" src-address=192.0.2.2/32 table=isp1
/routing rule add action=lookup comment="replies from ISP 2 address leave via ISP 2" src-address=198.51.100.2/32 table=isp2
/routing rule add action=lookup comment=default table=main
/system identity set name=edge
/user ssh-keys add info=quickchr@bench-b456d6d8-edge key="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM89Gf+GXRdKFcsEzhHKIOm69cspO/GGnob8QlmfBevy quickchr@bench-b456d6d8-edge" user=quickchr
/user address= comment=system default user disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=admin
/user address= disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=quickchr
