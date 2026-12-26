using System;

namespace Imperion.Client
{
    [Serializable] public sealed class ReliefGrid
    {
        public bool available;
        public string message;
        public string source;
        public string unit;
        public ReliefBounds bounds;
        public int width;
        public int height;
        public float noData;
        public float[] values;
    }

    [Serializable] public sealed class ReliefBounds
    {
        public float west, south, east, north;
    }

    [Serializable] public sealed class MapFeatureCollection
    {
        public string type;
        public string layer;
        public MapFeature[] features;
    }

    [Serializable] public sealed class MapFeature
    {
        public string code;
        public string countryCode;
        public string name;
        public MapPoint center;
        public MapPolygon[] polygons;
    }

    [Serializable] public sealed class MapPolygon
    {
        public MapRing[] rings;
    }

    [Serializable] public sealed class MapRing
    {
        public MapPoint[] points;
    }

    [Serializable] public sealed class MapPoint
    {
        public float x;
        public float y;
    }
}