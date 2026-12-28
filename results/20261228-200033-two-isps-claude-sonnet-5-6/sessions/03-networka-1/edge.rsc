/interface list add name=LAN
/ip ssh set password-authentication=yes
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
/routing table add fib name=to-staff
/routing table add fib name=to-guest
/routing table add fib name=via-isp1
/routing table add fib name=via-isp2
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
/ip route add comment="probe A via ISP 1" dst-address=203.0.113.21/32 gateway=192.0.2.1 scope=10
/ip route add comment="probe B via ISP 1" dst-address=203.0.113.22/32 gateway=192.0.2.1 scope=10
/ip route add comment="probe A via ISP 2" dst-address=203.0.113.41/32 gateway=198.51.100.1 scope=10
/ip route add comment="probe B via ISP 2" dst-address=203.0.113.42/32 gateway=198.51.100.1 scope=10
/ip route add check-gateway=ping comment="ISP 1 (probe B)" distance=4 gateway=203.0.113.22 routing-table=to-guest target-scope=11
/ip route add check-gateway=ping comment="ISP 1 (probe A)" distance=1 gateway=203.0.113.21 routing-table=main target-scope=11
/ip route add check-gateway=ping comment="ISP 1 (probe B)" distance=2 gateway=203.0.113.22 routing-table=main target-scope=11
/ip route add check-gateway=ping comment="ISP 2 (probe A)" distance=3 gateway=203.0.113.41 routing-table=main target-scope=11
/ip route add check-gateway=ping comment="ISP 2 (probe B)" distance=4 gateway=203.0.113.42 routing-table=main target-scope=11
/ip route add check-gateway=ping comment="ISP 1 (probe A)" distance=1 gateway=203.0.113.21 routing-table=to-staff target-scope=11
/ip route add check-gateway=ping comment="ISP 1 (probe B)" distance=2 gateway=203.0.113.22 routing-table=to-staff target-scope=11
/ip route add check-gateway=ping comment="ISP 2 (probe A)" distance=3 gateway=203.0.113.41 routing-table=to-staff target-scope=11
/ip route add check-gateway=ping comment="ISP 2 (probe B)" distance=4 gateway=203.0.113.42 routing-table=to-staff target-scope=11
/ip route add check-gateway=ping comment="ISP 2 (probe A)" distance=1 gateway=203.0.113.41 routing-table=to-guest target-scope=11
/ip route add check-gateway=ping comment="ISP 2 (probe B)" distance=2 gateway=203.0.113.42 routing-table=to-guest target-scope=11
/ip route add check-gateway=ping comment="ISP 1 (probe A)" distance=3 gateway=203.0.113.21 routing-table=to-guest target-scope=11
/ip route add comment="replies from ISP 1 address" gateway=192.0.2.1 routing-table=via-isp1
/ip route add comment="replies from ISP 2 address" gateway=198.51.100.1 routing-table=via-isp2
/routing rule add action=lookup-only-in-table comment="local: staff" dst-address=192.168.10.0/24 table=main
/routing rule add action=lookup-only-in-table comment="local: guests" dst-address=192.168.20.0/24 table=main
/routing rule add action=lookup-only-in-table comment="ISP 1 address" src-address=192.0.2.2/32 table=via-isp1
/routing rule add action=lookup-only-in-table comment="ISP 2 address" src-address=198.51.100.2/32 table=via-isp2
/routing rule add action=lookup-only-in-table comment="staff internet" src-address=192.168.10.0/24 table=to-staff
/routing rule add action=lookup-only-in-table comment="guest internet" src-address=192.168.20.0/24 table=to-guest
/system identity set name=edge
/user ssh-keys add info=quickchr@bench-b454273f-edge key="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGhb2FnmzZC44XhYtPMnrI6Cy6uDvkKkcTIjZSV1m49b quickchr@bench-b454273f-edge" user=quickchr
/user address= comment=system default user disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=admin
/user address= disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=quickchr
