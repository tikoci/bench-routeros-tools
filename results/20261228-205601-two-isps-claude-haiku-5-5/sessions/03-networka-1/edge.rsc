/interface list add name=LAN
/interface list add name=WAN
/ip settings set allow-fast-path=no
/ip ssh set password-authentication=yes
/interface ethernet set [ find default-name=ether1 ] disable-running-check=no
/interface ethernet set [ find default-name=ether2 ] disable-running-check=no
/interface ethernet set [ find default-name=ether3 ] disable-running-check=no
/interface ethernet set [ find default-name=ether4 ] disable-running-check=no
/interface ethernet set [ find default-name=ether5 ] disable-running-check=no
/interface list member add interface=ether4 list=LAN
/interface list member add interface=ether5 list=LAN
/interface list member add interface=ether2 list=WAN
/interface list member add interface=ether3 list=WAN
/ip address add address=192.0.2.2/30 comment="ISP 1" interface=ether2 network=192.0.2.0
/ip address add address=198.51.100.2/30 comment="ISP 2" interface=ether3 network=198.51.100.0
/ip address add address=192.168.10.1/24 comment=staff interface=ether4 network=192.168.10.0
/ip address add address=192.168.20.1/24 comment=guests interface=ether5 network=192.168.20.0
/routing table add fib name=to-isp1
/routing table add fib name=to-isp2
/ip dhcp-client add add-default-route=no interface=ether1 name=client1
/ip firewall filter add action=accept chain=input comment=management in-interface=ether1
/ip firewall filter add action=accept chain=input comment="accept established, related, untracked" connection-state=established,related,untracked
/ip firewall filter add action=drop chain=input comment="drop invalid" connection-state=invalid
/ip firewall filter add action=accept chain=input comment="accept ICMP" protocol=icmp
/ip firewall filter add action=drop chain=input comment="drop all not coming from LAN" in-interface-list=!LAN
/ip firewall filter add action=accept chain=forward comment="accept established, related, untracked" connection-state=established,related,untracked
/ip firewall filter add action=drop chain=forward comment="drop invalid" connection-state=invalid
/ip firewall filter add action=drop chain=forward comment="drop all not coming from LAN" connection-state=new in-interface-list=!LAN
/ip firewall nat add action=masquerade chain=srcnat comment="LANs to either ISP" out-interface-list=WAN src-address=192.168.0.0/16
/ip route add check-gateway=ping comment="ISP 1 default (main)" distance=1 dst-address=0.0.0.0/0 gateway=192.0.2.1
/ip route add check-gateway=ping comment="ISP 2 backup (main)" distance=2 dst-address=0.0.0.0/0 gateway=198.51.100.1
/ip route add check-gateway=ping comment="staff: ISP 1" distance=1 dst-address=0.0.0.0/0 gateway=192.0.2.1 routing-table=to-isp1
/ip route add check-gateway=ping comment="staff: ISP 2 backup" distance=2 dst-address=0.0.0.0/0 gateway=198.51.100.1 routing-table=to-isp1
/ip route add check-gateway=ping comment="guest: ISP 2" distance=1 dst-address=0.0.0.0/0 gateway=198.51.100.1 routing-table=to-isp2
/ip route add check-gateway=ping comment="guest: ISP 1 backup" distance=2 dst-address=0.0.0.0/0 gateway=192.0.2.1 routing-table=to-isp2
/routing rule add action=lookup comment="LANs and edge: main" dst-address=192.168.0.0/16 table=main
/routing rule add action=lookup comment="ISP 1 subnet: main" dst-address=192.0.2.0/30 table=main
/routing rule add action=lookup comment="ISP 2 subnet: main" dst-address=198.51.100.0/30 table=main
/routing rule add action=lookup comment="staff via ISP 1" src-address=192.168.10.0/24 table=to-isp1
/routing rule add action=lookup comment="guests via ISP 2" src-address=192.168.20.0/24 table=to-isp2
/routing rule add action=lookup comment="replies from ISP 1 address" src-address=192.0.2.2/32 table=to-isp1
/routing rule add action=lookup comment="replies from ISP 2 address" src-address=198.51.100.2/32 table=to-isp2
/system identity set name=edge
/user ssh-keys add info=quickchr@bench-d636da0c-edge key="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIB28BH4Fw0JedeaB1R7QQA5X4syhN3UAywbvTPbVyu8a quickchr@bench-d636da0c-edge" user=quickchr
/user address= comment=system default user disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=admin
/user address= disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=quickchr
