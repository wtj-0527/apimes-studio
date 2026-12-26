"""Minimal IPv4 Binding responder for the isolated test network."""
import socket
import struct

cookie = 0x2112A442
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as server:
    server.bind(("198.18.0.1", 3478))
    while True:
        packet, (address, port) = server.recvfrom(2048)
        if len(packet) < 20 or packet[:2] != b"\x00\x01" or packet[4:8] != struct.pack("!I", cookie):
            continue
        ip = int.from_bytes(socket.inet_aton(address), "big")
        mapped = struct.pack("!HHHHI", 0x20, 8, 1, port ^ (cookie >> 16), ip ^ cookie)
        server.sendto(struct.pack("!HH", 0x101, len(mapped)) + packet[4:20] + mapped, (address, port))
