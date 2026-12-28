/ip ssh set password-authentication=yes
/interface bridge add comment=loopback name=lo0
/interface ethernet set [ find default-name=ether1 ] disable-running-check=no
/interface ethernet set [ find default-name=ether2 ] disable-running-check=no
/interface ethernet set [ find default-name=ether3 ] disable-running-check=no
/ip address add address=10.255.0.2 interface=lo0 network=10.255.0.2
/ip address add address=10.0.12.2/24 comment="to r1" interface=ether2 network=10.0.12.0
/ip address add address=10.0.23.2/24 comment="to r3" interface=ether3 network=10.0.23.0
/ip dhcp-client add interface=ether1 name=client1
/ip firewall filter add action=accept chain=input comment="monitoring pings" protocol=icmp
/routing bfd configuration add interfaces=ether2,ether3 min-rx=100ms min-tx=100ms multiplier=3
/routing ospf instance add name=ospf-inst redistribute="" router-id=main version=2 vrf=main
/routing ospf area add area-id=0.0.0.0 instance=ospf-inst name=backbone type=default
/routing ospf interface-template add area=backbone interfaces=ether2 use-bfd=yes
/routing ospf interface-template add area=backbone interfaces=ether3 use-bfd=yes
/routing ospf interface-template add area=backbone interfaces=lo0 passive
/system identity set name=r2
/user ssh-keys add info=quickchr@bench-27b3361d-r2 key="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEjGdVxslX6umueKffArYYgPYQuoxz5Tl8zFlv9RXhVU quickchr@bench-27b3361d-r2" user=quickchr
/user address= comment=system default user disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=admin
/user address= disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=quickchr
