using System;

namespace Imperion.Client
{
    // JsonUtility ignores server fields not declared here; the full payload remains server-authoritative.
    [Serializable] public sealed class WorldSnapshot
    {
        public WorldResources world;
        public PlayerInfo[] players;
        public CountryEconomy[] economies;
        public CountryPopulation[] populations;
        public TerritoryInfo[] territories;
        public CityInfo[] cities;
        public UnitGroupInfo[] units;
        public BattleInfo[] battles;
        public ConstructionInfo[] construction;
        public long serverTime;
    }

    [Serializable] public sealed class WorldResources
    {
        public int food;
        public int wood;
        public int stone;
        public int gold;
        public long last_tick_at;
    }

    [Serializable] public sealed class PlayerInfo
    {
        public string player_id;
        public string country_code;
        public long created_at;
    }

    [Serializable] public sealed class CountryEconomy
    {
        public string country_code;
        public int food, wood, stone, gold, iron, coal, oil;
    }

    [Serializable] public sealed class CountryPopulation
    {
        public string country_code;
        public int population, employed, unemployed;
    }

    [Serializable] public sealed class TerritoryInfo
    {
        public string id;
        public string territory_id;
        public string country_code;
        public string owner_country;
        public string name;
    }

    [Serializable] public sealed class CityInfo
    {
        public string id;
        public string country_code;
        public string territory_id;
        public string name;
        public int population, level, prosperity;
        public float x, y;
    }

    [Serializable] public sealed class UnitGroupInfo
    {
        public string id;
        public string country_code;
        public string unit_type;
        public int quantity, morale;
        public float x, y;
    }

    [Serializable] public sealed class MoveUnitResult
    {
        public bool ok;
        public string orderId;
        public string groupId;
        public string targetTerritory;
        public WorldSnapshot snapshot;
    }

    [Serializable] public sealed class BattleInfo
    {
        public string id;
        public string attacker_country, defender_country, territory_id, status;
        public int attacker_losses, defender_losses;
    }

    [Serializable] public sealed class ConstructionInfo
    {
        public string id;
        public string country_code, building_type, territory_id;
        public bool completed;
        public float progress;
    }

    [Serializable] public sealed class WorldSocketMessage
    {
        public string type;
        public long serverTime;
        public WorldSnapshot snapshot;
    }
}