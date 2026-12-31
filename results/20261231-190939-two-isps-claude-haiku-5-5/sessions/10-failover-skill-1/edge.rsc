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
/routing table add comment="ISP 1 preferred" fib name=isp1
/routing table add comment="ISP 2 preferred" fib name=isp2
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
/ip route add comment="probe host via ISP 1 (a)" dst-address=203.0.113.10/32 gateway=192.0.2.1 scope=10
/ip route add comment="probe host via ISP 1 (b)" dst-address=203.0.113.11/32 gateway=192.0.2.1 scope=10
/ip route add comment="probe host via ISP 2 (a)" dst-address=203.0.113.20/32 gateway=198.51.100.1 scope=10
/ip route add comment="probe host via ISP 2 (b)" dst-address=203.0.113.21/32 gateway=198.51.100.1 scope=10
/ip route add check-gateway=ping comment="ISP 1 default (a)" distance=1 dst-address=0.0.0.0/0 gateway=203.0.113.10 routing-table=isp1 target-scope=11
/ip route add check-gateway=ping comment="ISP 1 default (b)" distance=2 dst-address=0.0.0.0/0 gateway=203.0.113.11 routing-table=isp1 target-scope=11
/ip route add check-gateway=ping comment="ISP 2 default (a)" distance=1 dst-address=0.0.0.0/0 gateway=203.0.113.20 routing-table=isp2 target-scope=11
/ip route add check-gateway=ping comment="ISP 2 default (b)" distance=2 dst-address=0.0.0.0/0 gateway=203.0.113.21 routing-table=isp2 target-scope=11
/routing rule add action=lookup comment="local networks stay in main" dst-address=192.168.0.0/16 table=main
/routing rule add action=lookup comment="staff prefer ISP 1" src-address=192.168.10.0/24 table=isp1
/routing rule add action=lookup comment="staff fall back to ISP 2" src-address=192.168.10.0/24 table=isp2
/routing rule add action=lookup comment="guests prefer ISP 2" src-address=192.168.20.0/24 table=isp2
/routing rule add action=lookup comment="guests fall back to ISP 1" src-address=192.168.20.0/24 table=isp1
/routing rule add action=lookup comment="replies on ISP 1 address leave via ISP 1" src-address=192.0.2.2/32 table=isp1
/routing rule add action=lookup comment="replies on ISP 2 address leave via ISP 2" src-address=198.51.100.2/32 table=isp2
/system identity set name=edge
/user ssh-keys add info=quickchr@bench-84ade7ec-edge key="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK+uulBHCKGARNwg0OmO7oNml27ALYDoSaX73qUvZ2hG quickchr@bench-84ade7ec-edge" user=quickchr
/user address= comment=system default user disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=admin
/user address= disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=quickchr
